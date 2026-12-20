import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { WorkspaceFileEntry } from "../../shared/types.ts";
import type { AgentTool } from "./guardWrapper.ts";

const MAX_FILE_BYTES = 512 * 1024; // 512 KiB max read/write for text workspace files
const MAX_TREE_ENTRIES = 500;
const MAX_SEARCH_MATCHES = 80;

export function ensureWorkspaceRoot(workspaceDir: string): string {
  fs.mkdirSync(workspaceDir, { recursive: true });
  const realRoot = fs.realpathSync(workspaceDir);

  // Seed a starter welcome note if the workspace is brand-new & empty
  const entries = fs.readdirSync(realRoot);
  if (entries.length === 0) {
    const welcomePath = path.join(realRoot, "WELCOME.md");
    fs.writeFileSync(
      welcomePath,
      [
        "# Personal AI Bot Workspace",
        "",
        "This sandboxed directory is shared between the **Workspace Files** viewer and your agent's `workspace.*` tools.",
        "",
        "## Security Boundaries",
        "- `workspace.list_files`, `workspace.read_file`, and `workspace.search_files` run at **Tier 0** (read-only).",
        "- `workspace.write_file` requires **Tier 1** approval (and escalates to **Tier 2** if the turn is tainted).",
        "- `workspace.delete_file` requires **Tier 2** biometric/TOTP step-up and is blocked on tainted turns.",
        "- All paths are strictly confined inside this workspace directory with traversal and symlink checks.",
        "",
        "Try editing this note, creating a new file, or asking the Agent Console to read or summarize it."
      ].join("\n"),
      "utf8"
    );
  }

  return realRoot;
}

/**
 * Strictly confines a relative path inside `workspaceDir`.
 * Rejects null bytes, absolute paths, `..` traversal, and symlink escapes.
 */
export function resolveConfinedWorkspacePath(
  workspaceDir: string,
  relPath: string,
  options?: { allowRoot?: boolean; mustExist?: boolean }
): { realRoot: string; targetPath: string; normalizedRelative: string } {
  const realRoot = ensureWorkspaceRoot(workspaceDir);
  const raw = (relPath ?? "").trim();

  if (raw.includes("\0")) {
    throw new Error("Invalid workspace path: null byte not allowed.");
  }

  if (!raw || raw === "." || raw === "/") {
    if (options?.allowRoot) {
      return { realRoot, targetPath: realRoot, normalizedRelative: "" };
    }
    throw new Error("A relative file path inside the workspace is required.");
  }

  if (path.isAbsolute(raw)) {
    throw new Error("Absolute paths are not permitted; use a path relative to the workspace root.");
  }

  const candidate = path.resolve(realRoot, raw);
  if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) {
    throw new Error("Path traversal blocked: target escapes the sandboxed workspace directory.");
  }

  // Verify existing path or nearest existing ancestor via realpathSync to prevent symlink escape
  let probe = candidate;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  const realProbe = fs.realpathSync(probe);
  if (realProbe !== realRoot && !realProbe.startsWith(realRoot + path.sep)) {
    throw new Error("Symlink escape blocked: resolved path leaves the sandboxed workspace.");
  }

  if (options?.mustExist && !fs.existsSync(candidate)) {
    throw new Error(`Workspace path not found: ${raw}`);
  }

  if (fs.existsSync(candidate)) {
    const realTarget = fs.realpathSync(candidate);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      throw new Error("Symlink escape blocked: file target leaves the sandboxed workspace.");
    }
  }

  const normalizedRelative = path.relative(realRoot, candidate).split(path.sep).join("/");
  return { realRoot, targetPath: candidate, normalizedRelative };
}

export function listWorkspaceTree(workspaceDir: string, subDir = ""): WorkspaceFileEntry[] {
  const { realRoot, targetPath } = resolveConfinedWorkspacePath(workspaceDir, subDir, {
    allowRoot: true,
    mustExist: true
  });

  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) {
    throw new Error("Target path is not a directory.");
  }

  const results: WorkspaceFileEntry[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 8 || results.length >= MAX_TREE_ENTRIES) return;
    const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    for (const item of items) {
      if (results.length >= MAX_TREE_ENTRIES) break;
      if (item.name === ".git" || item.name === "node_modules") continue;
      if (item.isSymbolicLink()) continue;

      const abs = path.join(dir, item.name);
      const rel = path.relative(realRoot, abs).split(path.sep).join("/");
      const itemStat = fs.statSync(abs);

      if (item.isDirectory()) {
        results.push({
          path: rel,
          name: item.name,
          kind: "dir",
          sizeBytes: 0,
          updatedAt: itemStat.mtimeMs
        });
        walk(abs, depth + 1);
      } else if (item.isFile()) {
        results.push({
          path: rel,
          name: item.name,
          kind: "file",
          sizeBytes: itemStat.size,
          updatedAt: itemStat.mtimeMs
        });
      }
    }
  };

  walk(targetPath, 0);
  return results;
}

export function readWorkspaceFile(
  workspaceDir: string,
  relPath: string
): { path: string; content: string; sizeBytes: number; updatedAt: number } {
  const { targetPath, normalizedRelative } = resolveConfinedWorkspacePath(workspaceDir, relPath, {
    mustExist: true
  });
  const stat = fs.statSync(targetPath);
  if (!stat.isFile()) {
    throw new Error(`"${normalizedRelative}" is not a regular file.`);
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(
      `File "${normalizedRelative}" is ${(stat.size / 1024).toFixed(1)} KB, exceeding the 512 KB text limit.`
    );
  }
  const buf = fs.readFileSync(targetPath);
  if (buf.includes(0)) {
    throw new Error(`File "${normalizedRelative}" appears to be binary and cannot be opened as UTF-8 text.`);
  }
  return {
    path: normalizedRelative,
    content: buf.toString("utf8"),
    sizeBytes: stat.size,
    updatedAt: stat.mtimeMs
  };
}

export function writeWorkspaceFile(
  workspaceDir: string,
  relPath: string,
  content: string
): { path: string; sizeBytes: number; updatedAt: number; created: boolean } {
  const { targetPath, normalizedRelative } = resolveConfinedWorkspacePath(workspaceDir, relPath);
  if (!normalizedRelative || normalizedRelative.startsWith(".git/")) {
    throw new Error("Invalid target path inside workspace.");
  }
  const byteLength = Buffer.byteLength(content, "utf8");
  if (byteLength > MAX_FILE_BYTES) {
    throw new Error(`Content size (${byteLength} bytes) exceeds the 512 KB workspace file limit.`);
  }

  const existed = fs.existsSync(targetPath);
  const parentDir = path.dirname(targetPath);
  fs.mkdirSync(parentDir, { recursive: true });
  // Re-verify confinement after mkdirSync
  resolveConfinedWorkspacePath(workspaceDir, normalizedRelative);
  const tempPath = path.join(parentDir, `.${path.basename(targetPath)}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tempPath, content, "utf8");
    fs.renameSync(tempPath, targetPath);
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // best-effort cleanup
      }
    }
    throw err;
  }
  const stat = fs.statSync(targetPath);

  return {
    path: normalizedRelative,
    sizeBytes: stat.size,
    updatedAt: stat.mtimeMs,
    created: !existed
  };
}

export function deleteWorkspaceFile(workspaceDir: string, relPath: string): { path: string; deleted: boolean } {
  const { targetPath, normalizedRelative } = resolveConfinedWorkspacePath(workspaceDir, relPath, {
    mustExist: true
  });
  const stat = fs.statSync(targetPath);
  if (stat.isDirectory()) {
    const children = fs.readdirSync(targetPath);
    if (children.length > 0) {
      throw new Error("Cannot delete non-empty directory via delete_file. Delete files inside it first.");
    }
    fs.rmdirSync(targetPath);
  } else {
    fs.unlinkSync(targetPath);
  }
  return { path: normalizedRelative, deleted: true };
}

export function searchWorkspaceFiles(
  workspaceDir: string,
  query: string
): Array<{ path: string; line: number; preview: string }> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const entries = listWorkspaceTree(workspaceDir);
  const matches: Array<{ path: string; line: number; preview: string }> = [];

  for (const entry of entries) {
    if (matches.length >= MAX_SEARCH_MATCHES) break;
    if (entry.kind !== "file" || entry.sizeBytes > MAX_FILE_BYTES) continue;

    try {
      const file = readWorkspaceFile(workspaceDir, entry.path);
      const lines = file.content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (matches.length >= MAX_SEARCH_MATCHES) break;
        if (lines[i].toLowerCase().includes(needle)) {
          matches.push({
            path: entry.path,
            line: i + 1,
            preview: lines[i].trim().slice(0, 180)
          });
        }
      }
    } catch {
      // skip binary or unreadable files
    }
  }

  return matches;
}

export function buildWorkspaceFileTools(workspaceDir: string): AgentTool[] {
  ensureWorkspaceRoot(workspaceDir);

  return [
    {
      name: "workspace.list_files",
      functionName: "workspace_list_files",
      description:
        "List files and subdirectories inside the host's sandboxed workspace directory (Tier 0 read-only).",
      executionLayer: 1,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          subDir: {
            type: "string",
            description: "Optional relative subdirectory inside workspace (default: root)"
          }
        }
      },
      async execute(args) {
        const subDir = typeof args.subDir === "string" ? args.subDir : "";
        const entries = listWorkspaceTree(workspaceDir, subDir);
        return {
          root: subDir || "/",
          count: entries.length,
          entries: entries.map((e) => ({
            path: e.path,
            kind: e.kind,
            sizeBytes: e.sizeBytes
          }))
        };
      }
    },
    {
      name: "workspace.read_file",
      functionName: "workspace_read_file",
      description:
        "Read UTF-8 text contents of a file inside the sandboxed host workspace (Tier 0 read-only).",
      executionLayer: 1,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path inside the workspace (e.g. 'WELCOME.md' or 'notes/plan.md')"
          }
        },
        required: ["path"]
      },
      async execute(args) {
        const relPath = String(args.path ?? "");
        const file = readWorkspaceFile(workspaceDir, relPath);
        return {
          path: file.path,
          sizeBytes: file.sizeBytes,
          content: file.content
        };
      }
    },
    {
      name: "workspace.search_files",
      functionName: "workspace_search_files",
      description:
        "Search text across files inside the sandboxed host workspace (Tier 0 read-only).",
      executionLayer: 1,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Case-insensitive search substring"
          }
        },
        required: ["query"]
      },
      async execute(args) {
        const query = String(args.query ?? "");
        const matches = searchWorkspaceFiles(workspaceDir, query);
        return { query, matchCount: matches.length, matches };
      }
    },
    {
      name: "workspace.write_file",
      functionName: "workspace_write_file",
      description:
        "Create or update a UTF-8 text file inside the sandboxed host workspace (Tier 1 approval; escalates to Tier 2 when tainted).",
      executionLayer: 1,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path to create or overwrite inside workspace"
          },
          content: {
            type: "string",
            description: "Full UTF-8 text content to write"
          }
        },
        required: ["path", "content"]
      },
      async execute(args) {
        const relPath = String(args.path ?? "");
        const content = String(args.content ?? "");
        return writeWorkspaceFile(workspaceDir, relPath, content);
      }
    },
    {
      name: "workspace.delete_file",
      functionName: "workspace_delete_file",
      description:
        "Delete a file inside the sandboxed host workspace (Tier 2 biometric/TOTP step-up; blocked when turn is tainted).",
      executionLayer: 1,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path of the file to delete"
          }
        },
        required: ["path"]
      },
      async execute(args) {
        const relPath = String(args.path ?? "");
        return deleteWorkspaceFile(workspaceDir, relPath);
      }
    }
  ];
}
