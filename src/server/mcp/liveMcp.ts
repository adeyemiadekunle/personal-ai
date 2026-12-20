import dns from "node:dns/promises";
import net from "node:net";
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

function isDisallowedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith("::ffff:")) {
    const tail = ip.slice(7);
    if (net.isIPv4(tail)) {
      return isDisallowedIp(tail);
    }
    const parts = tail.split(":");
    if (parts.length === 2) {
      const hi = Number.parseInt(parts[0], 16);
      const lo = Number.parseInt(parts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
        return isDisallowedIp(ipv4);
      }
    }
    return true;
  }

  const family = net.isIP(ip);
  if (family === 4) {
    const octets = ip.split(".").map((n) => Number.parseInt(n, 10));
    if (octets.length !== 4 || octets.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = octets;
    return (
      a === 0 || // 0.0.0.0/8
      a === 10 || // 10.0.0.0/8
      a === 127 || // 127.0.0.0/8
      (a === 169 && b === 254) || // 169.254.0.0/16 (link-local & cloud metadata)
      (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
      (a === 192 && b === 168) // 192.168.0.0/16
    );
  }

  if (family === 6) {
    return (
      ip === "::" ||
      ip === "::1" ||
      ip.startsWith("fc") || // fc00::/7 ULA
      ip.startsWith("fd") || // fc00::/7 ULA
      ip.startsWith("fe8") || // fe80::/10 link-local
      ip.startsWith("fe9") ||
      ip.startsWith("fea") ||
      ip.startsWith("feb")
    );
  }

  return false;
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

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    isDisallowedIp(host)
  ) {
    throw new Error("SSRF protection blocked private, loopback, or metadata MCP host.");
  }

  return parsed;
}

async function resolveAndValidateMcpHost(parsed: URL): Promise<void> {
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(host) !== 0) {
    if (isDisallowedIp(host)) {
      throw new Error("SSRF protection blocked private, loopback, or metadata MCP IP.");
    }
    return;
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (records.length === 0) {
    throw new Error(`Could not resolve MCP host "${host}".`);
  }
  for (const record of records) {
    if (isDisallowedIp(record.address)) {
      throw new Error("SSRF protection blocked MCP host resolving to a private or loopback IP.");
    }
  }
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
    await resolveAndValidateMcpHost(parsed);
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
      await resolveAndValidateMcpHost(parsed);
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
