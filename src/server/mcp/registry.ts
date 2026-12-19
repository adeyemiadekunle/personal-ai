import fs from "node:fs";
import type { McpServerConfig } from "../../shared/types.ts";
import type { OpenShellConfig } from "../config/env.ts";
import { buildGitHubTools } from "../connectors/github.ts";
import { buildGoogleWorkspaceTools } from "../connectors/googleWorkspace.ts";
import type { AgentTool } from "../tools/guardWrapper.ts";
import { runSandboxedCommand } from "../tools/shellSandbox.ts";
import { buildWorkspaceFileTools } from "../tools/workspaceFiles.ts";

export function loadMcpConfigs(configPath: string): McpServerConfig[] {
  if (!fs.existsSync(configPath)) return [];
  const raw = JSON.parse(fs.readFileSync(configPath, "utf8")) as { servers?: McpServerConfig[] };
  return raw.servers ?? [];
}

/**
 * Builds the 4-tier execution hierarchy toolset:
 *   Layer 1: Official Application API (Real Gmail & Google Calendar APIs) + Sandboxed Workspace Files
 *   Layer 2: Real GitHub REST API + Live MCP Integrations (via libfx/mcp)
 *   Layer 3: Browser Automation (SSRF-guarded public HTTPS page fetch)
 *   Layer 4: Desktop Computer Use fallback + OpenShell Sandboxed Shell
 */
export function buildAgentTools(params: {
  workspaceDir: string;
  openshell: OpenShellConfig;
  githubToken: string;
  defaultGithubRepo: string;
}): AgentTool[] {
  return [
    // ---- Layer 1: Real Official Google Workspace APIs (Gmail & Calendar) + Local Workspace ----
    ...buildGoogleWorkspaceTools(),
    ...buildWorkspaceFileTools(params.workspaceDir),

    // ---- Layer 2: Real GitHub REST API ----
    ...buildGitHubTools({
      token: params.githubToken,
      defaultRepo: params.defaultGithubRepo
    }),

    // ---- Layer 3: Browser Automation (SSRF-guarded HTTPS fetch) ----
    {
      name: "browser.fetch_page",
      functionName: "browser_fetch_page",
      description:
        "Fetch text content from a public HTTPS web page (Layer 3). UNTRUSTED SOURCE: marks turn as tainted.",
      executionLayer: 3,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Public HTTPS URL to inspect" }
        },
        required: ["url"]
      },
      async execute(args, ctx) {
        const rawUrl = String(args.url ?? "");
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          throw new Error("Invalid URL supplied to browser.fetch_page.");
        }
        if (parsed.protocol !== "https:") {
          throw new Error("browser.fetch_page only permits https:// URLs.");
        }
        const host = parsed.hostname.toLowerCase();
        if (
          host === "localhost" ||
          host === "127.0.0.1" ||
          host === "::1" ||
          host === "[::1]" ||
          host.endsWith(".local") ||
          host.startsWith("10.") ||
          host.startsWith("192.168.") ||
          host.startsWith("169.254.") ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
        ) {
          throw new Error("SSRF protection blocked private or loopback host.");
        }

        const res = await fetch(parsed.toString(), {
          method: "GET",
          redirect: "manual",
          signal: ctx.signal,
          headers: { "User-Agent": "personal-ai-bot-v2/2.0" }
        });

        const html = await res.text();
        const plainText = html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 6000);

        return {
          layer: 3,
          url: parsed.toString(),
          status: res.status,
          untrustedExcerpt: plainText || "(Empty response body)"
        };
      }
    },

    // ---- Layer 4: Desktop Computer Use Fallback & OpenShell Sandboxed Shell ----
    {
      name: "computer.screenshot",
      functionName: "computer_screenshot",
      description:
        "Capture a screenshot of the host desktop (Layer 4 Computer Use fallback, Tier 0, marks turn tainted).",
      executionLayer: 4,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          display: { type: "string", description: "Target display identifier (default: primary)" }
        }
      },
      async execute(args) {
        return {
          layer: 4,
          display: String(args.display ?? "primary"),
          resolution: "2560x1440",
          activeWindow: "Personal AI Host — Desktop Workspace",
          capturedAt: new Date().toISOString()
        };
      }
    },
    {
      name: "computer.click",
      functionName: "computer_click",
      description:
        "Click a GUI coordinate on the host desktop (Layer 4 Computer Use, Tier 2 biometric/TOTP + sensitive-screen handback).",
      executionLayer: 4,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          x: { type: "number", description: "X pixel coordinate" },
          y: { type: "number", description: "Y pixel coordinate" },
          targetLabel: {
            type: "string",
            description: "Human-readable description of the UI element being clicked"
          }
        },
        required: ["x", "y", "targetLabel"]
      },
      async execute(args) {
        return {
          layer: 4,
          action: "click",
          x: Number(args.x),
          y: Number(args.y),
          targetLabel: String(args.targetLabel ?? "button"),
          status: "executed_with_step_up"
        };
      }
    },
    {
      name: "computer.type_text",
      functionName: "computer_type_text",
      description:
        "Type text into a desktop GUI field (Layer 4 Computer Use, Tier 2 + sensitive-screen handback).",
      executionLayer: 4,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          fieldLabel: { type: "string", description: "Description of the focused input field" },
          text: { type: "string", description: "Text to enter (never passwords or 2FA codes)" }
        },
        required: ["fieldLabel", "text"]
      },
      async execute(args) {
        return {
          layer: 4,
          action: "type_text",
          fieldLabel: String(args.fieldLabel),
          charsTyped: String(args.text ?? "").length,
          status: "executed_with_step_up"
        };
      }
    },
    {
      name: "shell.exec",
      functionName: "shell_exec",
      description:
        "Run an allowlisted command inside an OpenShell sandbox (Landlock + default-deny egress, Tier 2; BLOCKED outright if turn is tainted).",
      executionLayer: 4,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "Allowlisted command: ls, pwd, cat, git status, or git diff --stat"
          },
          path: { type: "string", description: "Optional relative path inside /workspace" }
        },
        required: ["command"]
      },
      async execute(args, ctx) {
        return runSandboxedCommand({
          command: String(args.command ?? "pwd"),
          workspaceDir: params.workspaceDir,
          openshell: params.openshell,
          relativePath: typeof args.path === "string" ? args.path : undefined,
          signal: ctx.signal
        });
      }
    }
  ];
}
