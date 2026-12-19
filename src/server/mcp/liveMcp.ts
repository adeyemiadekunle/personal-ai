import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createMcpAdapter, type McpAdapter, type McpClient } from "libfx/mcp";
import type { LiveMcpServerRecord } from "../../shared/types.ts";
import type { AgentDatabase } from "../db/sqlite.ts";
import type { AgentTool } from "../tools/guardWrapper.ts";

interface ConnectedMcpEntry {
  id: string;
  name: string;
  url: string;
  prefix: string;
  adapter: McpAdapter;
  tools: AgentTool[];
}

export function validateMcpServerUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid MCP server URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Live MCP server URLs must use https://.");
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error("SSRF protection blocked private, loopback, or metadata MCP host.");
  }

  return parsed;
}

function sanitizePrefix(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return cleaned || "mcp";
}

/**
 * Manages live Streamable HTTP MCP server connections using @modelcontextprotocol/sdk
 * and adapts them via `libfx/mcp` (`createMcpAdapter`) into host-guardable AgentTool[].
 */
export class LiveMcpManager {
  private readonly db: AgentDatabase;
  private readonly connected = new Map<string, ConnectedMcpEntry>();
  private readonly errors = new Map<string, string>();
  private readonly onToolsChanged: () => void;

  constructor(db: AgentDatabase, onToolsChanged: () => void) {
    this.db = db;
    this.onToolsChanged = onToolsChanged;
  }

  async connectAllSaved(): Promise<void> {
    const saved = this.db.listLiveMcpServers().filter((s) => s.enabled);
    await Promise.allSettled(
      saved.map((srv) => this.connectServer(srv.id, srv.name, srv.url, srv.prefix))
    );
  }

  async addAndConnect(params: { name: string; url: string; prefix?: string }): Promise<LiveMcpServerRecord> {
    const parsed = validateMcpServerUrl(params.url);
    const name = params.name.trim().slice(0, 48) || parsed.hostname;
    const prefix = sanitizePrefix(params.prefix || name);

    const saved = this.db.upsertLiveMcpServer({
      name,
      url: parsed.toString(),
      prefix
    });

    await this.connectServer(saved.id, saved.name, saved.url, saved.prefix);
    const list = this.listServers();
    const match = list.find((s) => s.id === saved.id);
    if (!match) {
      throw new Error("Failed to register live MCP server.");
    }
    return match;
  }

  async removeServer(id: string): Promise<void> {
    const existing = this.connected.get(id);
    if (existing) {
      try {
        await existing.adapter.close();
      } catch {
        // ignore close failure
      }
      this.connected.delete(id);
    }
    this.errors.delete(id);
    this.db.deleteLiveMcpServer(id);
    this.onToolsChanged();
  }

  private async connectServer(id: string, name: string, urlStr: string, prefix: string): Promise<void> {
    const prev = this.connected.get(id);
    if (prev) {
      try {
        await prev.adapter.close();
      } catch {
        // ignore
      }
      this.connected.delete(id);
    }

    try {
      const parsed = validateMcpServerUrl(urlStr);
      const client = new Client({ name: "personal-ai-bot-v2", version: "2.0.0" });
      const transport = new StreamableHTTPClientTransport(parsed);
      await client.connect(transport);

      const adapter = await createMcpAdapter(client as unknown as McpClient, {
        serverName: name,
        prefix: `${prefix}_`
      });

      const adaptedTools: AgentTool[] = adapter.tools.map((fxTool) => ({
        name: `mcp.${prefix}.${fxTool.name.replace(new RegExp(`^${prefix}_`), "")}`,
        functionName: fxTool.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64),
        description: `[Live MCP: ${name}] ${fxTool.description}`,
        executionLayer: 2,
        idempotent: false,
        parameters: {
          type: "object",
          properties:
            (fxTool.inputSchema?.properties as Record<string, { type: string; description: string }>) ?? {},
          required: Array.isArray(fxTool.inputSchema?.required)
            ? (fxTool.inputSchema.required as string[])
            : undefined
        },
        async execute(args, ctx) {
          return fxTool.execute(args, {
            signal: ctx.signal,
            executionId: `mcp-${Date.now()}`,
            sessionId: ctx.turnState.turnId
          });
        }
      }));

      this.connected.set(id, {
        id,
        name,
        url: parsed.toString(),
        prefix,
        adapter,
        tools: adaptedTools
      });
      this.errors.delete(id);
      this.onToolsChanged();
    } catch (err) {
      this.errors.set(id, err instanceof Error ? err.message : String(err));
    }
  }

  getAdaptedTools(): AgentTool[] {
    const all: AgentTool[] = [];
    for (const entry of this.connected.values()) {
      all.push(...entry.tools);
    }
    return all;
  }

  listServers(): LiveMcpServerRecord[] {
    return this.db.listLiveMcpServers().map((s) => {
      const live = this.connected.get(s.id);
      return {
        id: s.id,
        name: s.name,
        url: s.url,
        prefix: s.prefix,
        enabled: s.enabled,
        connected: Boolean(live),
        toolCount: live?.tools.length ?? 0,
        lastError: this.errors.get(s.id) ?? null,
        createdAt: s.createdAt
      };
    });
  }

  async closeAll(): Promise<void> {
    for (const entry of this.connected.values()) {
      try {
        await entry.adapter.close();
      } catch {
        // ignore
      }
    }
    this.connected.clear();
  }
}
