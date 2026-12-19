import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";

export interface StarterFileSummary {
  path: string;
  category: "Config & Scripts" | "Skills" | "Database & Security" | "Orchestrator & Runtime" | "PWA";
  description: string;
  sizeBytes: number;
}

const STARTER_MANIFEST: Array<{
  archivePath: string;
  sourcePath: string;
  category: StarterFileSummary["category"];
  description: string;
}> = [
  {
    archivePath: ".env.example",
    sourcePath: ".env.example",
    category: "Config & Scripts",
    description: "Host daemon environment template (Tailscale RP_ID, SQLite DATA_DIR, VAPID, Policy allowlists)"
  },
  {
    archivePath: "scripts/tailscale-serve.sh",
    sourcePath: "scripts/tailscale-serve.sh",
    category: "Config & Scripts",
    description: "Exposes 127.0.0.1 daemon strictly inside private Tailscale tailnet (never public funnel)"
  },
  {
    archivePath: "config/risk-policy.json",
    sourcePath: "config/risk-policy.json",
    category: "Config & Scripts",
    description: "Fail-closed risk tiers, untrustedSource markers, taint escalations, and sensitive patterns"
  },
  {
    archivePath: "config/mcp-servers.example.json",
    sourcePath: "config/mcp-servers.example.json",
    category: "Config & Scripts",
    description: "4-tier execution hierarchy MCP & API connector definitions"
  },
  {
    archivePath: "config/openshell-policy.yaml",
    sourcePath: "config/openshell-policy.yaml",
    category: "Config & Scripts",
    description: "OpenShell v1 Landlock LSM + default-deny egress sandbox policy YAML"
  },
  {
    archivePath: "skills/gmail-draft-first/SKILL.md",
    sourcePath: "skills/gmail-draft-first/SKILL.md",
    category: "Skills",
    description: "Draft-first outbound email workflow and untrusted body handling"
  },
  {
    archivePath: "skills/github-safe-ops/SKILL.md",
    sourcePath: "skills/github-safe-ops/SKILL.md",
    category: "Skills",
    description: "Feature-branch PR workflow and scoped repository guardrails"
  },
  {
    archivePath: "skills/computer-use-safety/SKILL.md",
    sourcePath: "skills/computer-use-safety/SKILL.md",
    category: "Skills",
    description: "Layer 4 GUI fallback safety and sensitive-screen handback rule"
  },
  {
    archivePath: "src/db/migrations.sql",
    sourcePath: "src/server/db/migrations.sql",
    category: "Database & Security",
    description: "SQLite WAL schema: approvals, audit_log, auth, memory_episodic, memory_semantic + FTS5"
  },
  {
    archivePath: "src/db/sqlite.ts",
    sourcePath: "src/server/db/sqlite.ts",
    category: "Database & Security",
    description: "Transactional node:sqlite WAL database wrapper and FTS5 recall queries"
  },
  {
    archivePath: "src/security/policyEngine.ts",
    sourcePath: "src/server/security/policyEngine.ts",
    category: "Database & Security",
    description: "Dedicated AuthZ engine: resource scopes, canonical arg SHA-256, taint escalation"
  },
  {
    archivePath: "src/security/approvalQueue.ts",
    sourcePath: "src/server/security/approvalQueue.ts",
    category: "Database & Security",
    description: "Transactional pending approval queue with action-bound SHA-256 challenge and single-use burn"
  },
  {
    archivePath: "src/security/webauthn.ts",
    sourcePath: "src/server/security/webauthn.ts",
    category: "Database & Security",
    description: "@simplewebauthn/server passkey registration, login, and action-bound step-up"
  },
  {
    archivePath: "src/security/totpFallback.ts",
    sourcePath: "src/server/security/totpFallback.ts",
    category: "Database & Security",
    description: "AES-256-GCM encrypted RFC 6238 TOTP fallback with sliding-window lockout"
  },
  {
    archivePath: "src/tools/guardWrapper.ts",
    sourcePath: "src/server/tools/guardWrapper.ts",
    category: "Orchestrator & Runtime",
    description: "Host-enforced tool guard: PolicyEngine, taint propagation, idempotent:false, AbortSignal"
  },
  {
    archivePath: "src/tools/shellSandbox.ts",
    sourcePath: "src/server/tools/shellSandbox.ts",
    category: "Orchestrator & Runtime",
    description: "OpenShell (@ai-openshell/sdk) sandboxed shell executor with Landlock YAML policy & AbortSignal"
  },
  {
    archivePath: "src/tools/workspaceFiles.ts",
    sourcePath: "src/server/tools/workspaceFiles.ts",
    category: "Orchestrator & Runtime",
    description: "Confined sandbox workspace file tools (list, read, search, write, delete) with symlink/traversal blocking"
  },
  {
    archivePath: "src/agent/geminiMedia.ts",
    sourcePath: "src/server/agent/geminiMedia.ts",
    category: "Orchestrator & Runtime",
    description: "Server-side Gemini voice transcription (gemini-3.5-transcribe), TTS (gemini-3.8-flash-lite-tts), and PDF extraction"
  },
  {
    archivePath: "src/orchestrator/memory.ts",
    sourcePath: "src/server/orchestrator/memory.ts",
    category: "Orchestrator & Runtime",
    description: "Three-tier Working / Episodic / Semantic FTS5 memory orchestrator"
  },
  {
    archivePath: "src/orchestrator/workflows.ts",
    sourcePath: "src/server/orchestrator/workflows.ts",
    category: "Orchestrator & Runtime",
    description: "Morning Briefing, PR Readiness Check, and Draft-First Email Reply definitions"
  },
  {
    archivePath: "src/orchestrator/scheduler.ts",
    sourcePath: "src/server/orchestrator/scheduler.ts",
    category: "Orchestrator & Runtime",
    description: "Background workflow scheduler executing due enabled jobs and logging run history"
  },
  {
    archivePath: "src/connectors/googleWorkspace.ts",
    sourcePath: "src/server/connectors/googleWorkspace.ts",
    category: "Orchestrator & Runtime",
    description: "Real Gmail & Google Calendar API connector using per-turn in-memory OAuth token"
  },
  {
    archivePath: "src/connectors/github.ts",
    sourcePath: "src/server/connectors/github.ts",
    category: "Orchestrator & Runtime",
    description: "Real GitHub REST API connector using server-side GITHUB_MCP_TOKEN"
  },
  {
    archivePath: "src/mcp/liveMcp.ts",
    sourcePath: "src/server/mcp/liveMcp.ts",
    category: "Orchestrator & Runtime",
    description: "Live MCP client manager (@modelcontextprotocol/sdk + libfx/mcp) with SSRF guard"
  },
  {
    archivePath: "src/notifications/webPush.ts",
    sourcePath: "src/server/notifications/webPush.ts",
    category: "Orchestrator & Runtime",
    description: "VAPID Web Push dispatcher enforcing iOS Safari visible-notification contract"
  },
  {
    archivePath: "src/agent/fxAdapter.ts",
    sourcePath: "src/server/agent/fxAdapter.ts",
    category: "Orchestrator & Runtime",
    description: "vercel-labs/fx (libfx) native agent harness with durable multi-session state, steering, Gemini provider, and host-guarded tools"
  },
  {
    archivePath: "web/manifest.webmanifest",
    sourcePath: "public/manifest.webmanifest",
    category: "PWA",
    description: "Standalone installable Web App Manifest"
  },
  {
    archivePath: "web/sw.js",
    sourcePath: "public/sw.js",
    category: "PWA",
    description: "Visible Web Push notification handler that never caches /api/* endpoints"
  }
];

export function listStarterFiles(rootDir: string): StarterFileSummary[] {
  const out: StarterFileSummary[] = [];
  for (const item of STARTER_MANIFEST) {
    const abs = path.resolve(rootDir, item.sourcePath);
    if (fs.existsSync(abs)) {
      const stat = fs.statSync(abs);
      out.push({
        path: item.archivePath,
        category: item.category,
        description: item.description,
        sizeBytes: stat.size
      });
    }
  }
  return out;
}

export function readStarterFileContent(rootDir: string, archivePath: string): string | null {
  const found = STARTER_MANIFEST.find((item) => item.archivePath === archivePath);
  if (!found) return null;
  const abs = path.resolve(rootDir, found.sourcePath);
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, "utf8");
}

export async function buildStarterZipBuffer(rootDir: string): Promise<Buffer> {
  const zip = new JSZip();
  const folder = zip.folder("personal-ai-bot-v2");
  if (!folder) throw new Error("Failed to create zip folder.");

  for (const item of STARTER_MANIFEST) {
    const abs = path.resolve(rootDir, item.sourcePath);
    if (fs.existsSync(abs)) {
      folder.file(item.archivePath, fs.readFileSync(abs, "utf8"));
    }
  }

  folder.file(
    "README.md",
    `# Personal AI Bot v2 Starter Kit

Exported directly from your Personal AI Bot v2 host workspace.

## Quick Start on Your Always-On Mac or PC
1. Requires **Node.js 22 LTS+** (with built-in \`node:sqlite\` WAL + FTS5) and **Tailscale** (MagicDNS + HTTPS enabled).
2. Copy \`.env.example\` to \`.env\`, set \`SECRET_KEY_HEX\` (\`openssl rand -hex 32\`), \`WEBAUTHN_RP_ID\`, and \`WEBAUTHN_ORIGIN\`.
3. Expose localhost strictly inside your tailnet:
   \`\`\`bash
   bash scripts/tailscale-serve.sh 8787
   \`\`\`
4. Never use \`tailscale funnel\`; keep all secrets and SQLite \`./data/agent.db\` strictly on the host machine.
`
  );

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
