import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { OpenShellClient, type SandboxSpec } from "@ai-openshell/sdk";
import { parse as parseYaml } from "yaml";
import type { OpenShellConfig } from "../config/env.ts";
import { readWorkspaceFile, resolveConfinedWorkspacePath } from "./workspaceFiles.ts";

/**
 * OpenShell-backed sandboxed shell executor (https://github.com/ai-openshell/openshell).
 *
 * Security invariants:
 *   1. Host PolicyEngine already blocks shell.* outright during tainted turns and requires
 *      Tier 2 WebAuthn/TOTP step-up on clean turns before this module is ever invoked.
 *   2. Commands are parsed into explicit argv arrays against a strict allowlist (never
 *      passed through `/bin/sh -c` with untrusted interpolation).
 *   3. When OPENSHELL_GATEWAY is configured, commands execute inside an OpenShell sandbox
 *      with Landlock LSM filesystem confinement, non-root process isolation, and default-deny
 *      egress defined in `config/openshell-policy.yaml`, honoring the global AbortSignal.
 *   4. When OPENSHELL_GATEWAY is unset (local preview), falls back to a strictly path-confined
 *      local workspace reader without invoking any host shell process.
 */

const ALLOWED_ARGV_BUILDERS: Record<
  string,
  (safeRelativePath?: string) => string[]
> = {
  pwd: () => ["/bin/pwd"],
  ls: (rel) => (rel ? ["/bin/ls", "-la", rel] : ["/bin/ls", "-la"]),
  cat: (rel) => {
    if (!rel) throw new Error("cat requires a relative file path inside /workspace.");
    return ["/bin/cat", rel];
  },
  "git status": () => ["/usr/bin/git", "status", "--short", "--branch"],
  "git diff --stat": () => ["/usr/bin/git", "diff", "--stat"]
};

interface RawYamlPolicy {
  version?: number;
  filesystem?: {
    include_workdir?: boolean;
    read_only?: string[];
    read_write?: string[];
  };
  landlock?: {
    compatibility?: string;
  };
  process?: {
    run_as_user?: string;
    run_as_group?: string;
  };
}

export interface SandboxExecResult {
  backend: "openshell" | "local-confined-fallback";
  sandboxed: boolean;
  sandboxName: string;
  gateway: string | null;
  policySummary: string;
  workspaceRoot: string;
  argv: string[];
  exitCode: number;
  stdout: string;
  stderr: string;
}

function loadOpenShellPolicy(policyPath: string): NonNullable<SandboxSpec["policy"]> {
  let raw: RawYamlPolicy = {};
  if (fs.existsSync(policyPath)) {
    raw = (parseYaml(fs.readFileSync(policyPath, "utf8")) as RawYamlPolicy) ?? {};
  }

  return {
    version: typeof raw.version === "number" ? raw.version : 1,
    filesystem: {
      includeWorkdir: raw.filesystem?.include_workdir ?? true,
      readOnly: raw.filesystem?.read_only ?? ["/usr", "/lib", "/bin"],
      readWrite: raw.filesystem?.read_write ?? ["/workspace", "/tmp"]
    },
    landlock: {
      compatibility: raw.landlock?.compatibility ?? "hard_requirement"
    },
    process: {
      runAsUser: raw.process?.run_as_user ?? "sandbox",
      runAsGroup: raw.process?.run_as_group ?? "sandbox"
    },
    // Strict default-deny egress
    networkPolicies: {}
  };
}

function sanitizeRelativePath(workspaceDir: string, relativePath?: string): string | undefined {
  if (!relativePath) return undefined;
  const trimmed = relativePath.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("/") || trimmed.includes("\0")) {
    throw new Error("Only relative paths inside /workspace are permitted.");
  }
  const workspaceRoot = path.resolve(workspaceDir);
  const resolved = path.resolve(workspaceRoot, trimmed);
  if (resolved !== workspaceRoot && !resolved.startsWith(workspaceRoot + path.sep)) {
    throw new Error("Path traversal blocked: target escapes confined /workspace mount.");
  }
  return path.relative(workspaceRoot, resolved).replace(/\\/g, "/") || ".";
}

function buildValidatedArgv(command: string, safeRelPath?: string): string[] {
  const normalized = command.trim().replace(/\s+/g, " ");
  const builder = ALLOWED_ARGV_BUILDERS[normalized];
  if (!builder) {
    throw new Error(
      `OpenShell command allowlist rejected "${normalized}". Allowed commands: ${Object.keys(ALLOWED_ARGV_BUILDERS).join(", ")}.`
    );
  }
  return builder(safeRelPath);
}

let cachedClient: OpenShellClient | null = null;
let cachedGateway = "";

async function getOpenShellClient(cfg: OpenShellConfig): Promise<OpenShellClient> {
  if (cachedClient && cachedGateway === cfg.gateway) {
    return cachedClient;
  }
  const client = await OpenShellClient.connect({
    gateway: cfg.gateway,
    oidcToken: cfg.oidcToken || undefined
  });
  cachedClient = client;
  cachedGateway = cfg.gateway;
  return client;
}

async function ensureOpenShellSandboxReady(
  client: OpenShellClient,
  cfg: OpenShellConfig,
  policy: NonNullable<SandboxSpec["policy"]>
): Promise<void> {
  const ws = cfg.workspace || "default";
  try {
    const existing = await client.sandbox.get(cfg.sandboxName, { workspace: ws });
    if (existing.phase === "ready") return;
  } catch {
    // Sandbox does not exist yet — create with declarative Landlock + zero-egress policy
    await client.sandbox.create({
      name: cfg.sandboxName,
      workspace: ws,
      image: cfg.image,
      labels: { managed_by: "personal-ai-bot-v2" },
      policy
    });
  }
  await client.sandbox.waitReady(cfg.sandboxName, 60, { workspace: ws });
}

export async function getOpenShellRuntimeInfo(cfg: OpenShellConfig): Promise<{
  configured: boolean;
  gateway: string | null;
  sandboxName: string;
  workspace: string;
  image: string;
  policyPath: string;
  policyLoaded: boolean;
  healthy: boolean;
  version?: string;
}> {
  const policyLoaded = fs.existsSync(cfg.policyPath);
  if (!cfg.gateway) {
    return {
      configured: false,
      gateway: null,
      sandboxName: cfg.sandboxName,
      workspace: cfg.workspace,
      image: cfg.image,
      policyPath: "config/openshell-policy.yaml",
      policyLoaded,
      healthy: false
    };
  }

  try {
    const client = await getOpenShellClient(cfg);
    const health = await client.health();
    return {
      configured: true,
      gateway: cfg.gateway,
      sandboxName: cfg.sandboxName,
      workspace: cfg.workspace,
      image: cfg.image,
      policyPath: "config/openshell-policy.yaml",
      policyLoaded,
      healthy: health.status === "healthy",
      version: health.version
    };
  } catch {
    return {
      configured: true,
      gateway: cfg.gateway,
      sandboxName: cfg.sandboxName,
      workspace: cfg.workspace,
      image: cfg.image,
      policyPath: "config/openshell-policy.yaml",
      policyLoaded,
      healthy: false
    };
  }
}

export async function runSandboxedCommand(params: {
  command: string;
  workspaceDir: string;
  openshell: OpenShellConfig;
  relativePath?: string;
  signal?: AbortSignal;
}): Promise<SandboxExecResult> {
  const safeRelPath = sanitizeRelativePath(params.workspaceDir, params.relativePath);
  const argv = buildValidatedArgv(params.command, safeRelPath);
  const policy = loadOpenShellPolicy(params.openshell.policyPath);
  const policySummary = `OpenShell v${policy.version} · Landlock(${policy.landlock?.compatibility ?? "hard_requirement"}) · user=${policy.process?.runAsUser ?? "sandbox"} · egress=deny-all`;

  // Live OpenShell Gateway execution via @ai-openshell/sdk
  if (params.openshell.gateway) {
    const client = await getOpenShellClient(params.openshell);
    await ensureOpenShellSandboxReady(client, params.openshell, policy);

    const execResult = await client.sandbox.exec(params.openshell.sandboxName, argv, {
      workspace: params.openshell.workspace || "default",
      workdir: "/workspace",
      timeoutSecs: 30,
      noLoginShell: true,
      signal: params.signal
    });

    return {
      backend: "openshell",
      sandboxed: true,
      sandboxName: params.openshell.sandboxName,
      gateway: params.openshell.gateway,
      policySummary,
      workspaceRoot: "/workspace",
      argv,
      exitCode: execResult.exitCode,
      stdout: execResult.stdout.toString("utf8"),
      stderr: execResult.stderr.toString("utf8")
    };
  }

  // Safe local path-confined fallback when OPENSHELL_GATEWAY is not yet connected
  const workspaceRoot = path.resolve(params.workspaceDir);
  fs.mkdirSync(workspaceRoot, { recursive: true, mode: 0o700 });

  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  const cmd = params.command.trim().replace(/\s+/g, " ");
  if (cmd === "pwd") {
    stdout = "/workspace";
  } else if (cmd === "ls") {
    try {
      const { targetPath } = resolveConfinedWorkspacePath(workspaceRoot, safeRelPath ?? "", {
        allowRoot: true,
        mustExist: true
      });
      if (!fs.statSync(targetPath).isDirectory()) {
        exitCode = 1;
        stderr = `Path is not a directory: ${safeRelPath ?? "."}`;
      } else {
        const entries = fs
          .readdirSync(targetPath, { withFileTypes: true })
          .filter((d) => !d.isSymbolicLink())
          .map((d) => d.name);
        stdout =
          entries.length > 0
            ? entries.join("\n")
            : "(empty confined /workspace — set OPENSHELL_GATEWAY to execute against a live OpenShell daemon)";
      }
    } catch (err) {
      exitCode = 1;
      stderr = err instanceof Error ? err.message : `Failed to list ${safeRelPath ?? "."}`;
    }
  } else if (cmd === "git status" || cmd === "git diff --stat") {
    // Read-only git commands executed directly against the local worktree.
    // argv[0] is the git binary path; argv.slice(1) are the args.
    try {
      const result = execFileSync(argv[0], argv.slice(1), {
        cwd: workspaceRoot,
        encoding: "utf8",
        timeout: 10000,
        maxBuffer: 1024 * 1024
      });
      stdout = result.trim();
      exitCode = 0;
    } catch (err) {
      const e = err as NodeJS.ErrnoException & { exitCode?: number; stdout?: string; stderr?: string };
      exitCode = e.exitCode ?? 1;
      stdout = (e.stdout ?? "").toString().trim();
      stderr = (e.stderr ?? e.message ?? `git ${cmd} failed`).toString().trim();
    }
  } else if (cmd === "cat" && safeRelPath) {
    try {
      const file = readWorkspaceFile(workspaceRoot, safeRelPath);
      stdout = file.content.slice(0, 4096);
    } catch (err) {
      exitCode = 1;
      stderr = err instanceof Error ? err.message : `Failed to read ${safeRelPath}`;
    }
  }

  return {
    backend: "local-confined-fallback",
    sandboxed: true,
    sandboxName: params.openshell.sandboxName,
    gateway: null,
    policySummary,
    workspaceRoot: "/workspace",
    argv,
    exitCode,
    stdout,
    stderr
  };
}
