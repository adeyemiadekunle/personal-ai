import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import { apiFetch } from "../lib/api";
import type {
  ExecutionLayer,
  LiveMcpServerRecord,
  RiskTier
} from "../shared/types";
import {
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  toast
} from "./ui";

interface GuardedToolSummary {
  name: string;
  description: string;
  executionLayer: ExecutionLayer;
  idempotent: boolean;
  baseTier: RiskTier;
  taintedTier: RiskTier;
  blockedWhenTainted: boolean;
  untrustedSource: boolean;
  overridden?: boolean;
}

interface FxRuntimeInfo {
  harness: "libfx";
  apiVersion: number;
  backend: "native" | "wasm-jspi" | "unavailable";
  provider: "google";
  model: string;
  durability: "local" | "memory";
}

interface OpenShellRuntimeInfo {
  configured: boolean;
  sandboxName: string;
  image: string;
  healthy: boolean;
  version?: string;
}

const TIER_OPTIONS: { value: RiskTier; label: string }[] = [
  { value: 0, label: "Auto" },
  { value: 1, label: "Tap" },
  { value: 2, label: "Passkey" }
];

function approvalLabel(tier: RiskTier): string {
  if (tier === 0) return "Automatic";
  if (tier === 1) return "Tap to approve";
  return "Passkey / Code";
}

export function McpTiersView() {
  const [liveServers, setLiveServers] = useState<LiveMcpServerRecord[]>([]);
  const [fxRuntime, setFxRuntime] = useState<FxRuntimeInfo | null>(null);
  const [openshell, setOpenshell] = useState<OpenShellRuntimeInfo | null>(null);
  const [tools, setTools] = useState<GuardedToolSummary[]>([]);
  const [showTools, setShowTools] = useState(true);
  const [toolSearch, setToolSearch] = useState("");
  const [savingTool, setSavingTool] = useState<string | null>(null);

  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpPrefix, setMcpPrefix] = useState("");
  const [mcpSubmitting, setMcpSubmitting] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);

  const loadAll = async () => {
    const data = await apiFetch<{
      liveServers?: LiveMcpServerRecord[];
      fx?: FxRuntimeInfo;
      openshell?: OpenShellRuntimeInfo;
      tools: GuardedToolSummary[];
    }>("/api/mcp");
    setLiveServers(data.liveServers ?? []);
    setFxRuntime(data.fx ?? null);
    setOpenshell(data.openshell ?? null);
    setTools(data.tools);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [tools, toolSearch]);

  const overriddenCount = useMemo(
    () => tools.filter((t) => t.overridden).length,
    [tools]
  );

  const handleUpdateToolTier = async (toolName: string, tier: RiskTier | null) => {
    setSavingTool(toolName);
    try {
      const res = await apiFetch<{
        ok: boolean;
        toolName: string;
        baseTier: RiskTier;
        taintedTier: RiskTier;
        blockedWhenTainted: boolean;
        overridden: boolean;
      }>(`/api/policy/tools/${encodeURIComponent(toolName)}`, {
        method: "PATCH",
        body: JSON.stringify({ tier })
      });
      setTools((prev) =>
        prev.map((t) =>
          t.name === toolName
            ? {
                ...t,
                baseTier: res.baseTier,
                taintedTier: res.taintedTier,
                blockedWhenTainted: res.blockedWhenTainted,
                overridden: res.overridden
              }
            : t
        )
      );
      if (tier === null) {
        toast.success(`Reset ${toolName} to default`);
      } else {
        toast.success(`${toolName} set to ${approvalLabel(tier)}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update permission.");
    } finally {
      setSavingTool(null);
    }
  };

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpUrl.trim() || mcpSubmitting) return;
    setMcpError(null);
    setMcpSubmitting(true);
    try {
      await apiFetch("/api/mcp/servers", {
        method: "POST",
        body: JSON.stringify({
          name: mcpName.trim(),
          url: mcpUrl.trim(),
          prefix: mcpPrefix.trim()
        })
      });
      setMcpName("");
      setMcpUrl("");
      setMcpPrefix("");
      await loadAll();
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : "Could not connect service.");
    } finally {
      setMcpSubmitting(false);
    }
  };

  const handleDeleteMcp = async (id: string) => {
    await apiFetch(`/api/mcp/servers/${id}`, { method: "DELETE" });
    await loadAll();
  };

  return (
    <div className="max-w-4xl mx-auto w-full px-5 sm:px-6 py-7 space-y-7">
      <h1 className="text-xl font-bold tracking-tight text-foreground">
        Integrations
      </h1>

      {/* Remote MCP Connections */}
      <Card className="p-5 space-y-4">
        <h2 className="text-sm font-semibold text-foreground">
          MCP Servers
        </h2>

        <form onSubmit={handleAddMcp} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <Input
            type="text"
            value={mcpName}
            onChange={(e) => setMcpName(e.target.value)}
            placeholder="Name (e.g. Linear)"
            className="md:col-span-3 text-xs"
          />
          <Input
            type="url"
            required
            value={mcpUrl}
            onChange={(e) => setMcpUrl(e.target.value)}
            placeholder="https://mcp.example.com"
            className="md:col-span-5 text-xs font-mono"
          />
          <Input
            type="text"
            value={mcpPrefix}
            onChange={(e) => setMcpPrefix(e.target.value)}
            placeholder="Prefix"
            className="md:col-span-2 text-xs font-mono"
          />
          <Button
            type="submit"
            disabled={mcpSubmitting || !mcpUrl.trim()}
            className="md:col-span-2"
          >
            <Plus className="w-3.5 h-3.5" />
            {mcpSubmitting ? "Connecting…" : "Connect"}
          </Button>
        </form>

        {mcpError && <p className="text-xs text-destructive">{mcpError}</p>}

        {liveServers.length > 0 ? (
          <div className="divide-y divide-border border-t border-border pt-2">
            {liveServers.map((srv) => (
              <div
                key={srv.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground flex items-center gap-2">
                    <span>{srv.name}</span>
                    <span
                      className={
                        srv.connected
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-destructive"
                      }
                    >
                      {srv.connected ? `${srv.toolCount} tools` : "Offline"}
                    </span>
                  </div>
                  <div className="font-mono text-muted-foreground truncate">{srv.url}</div>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void handleDeleteMcp(srv.id)}
                  aria-label={`Remove ${srv.name}`}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No external MCP servers added.
          </p>
        )}
      </Card>

      {/* Built-in Services */}
      <Card className="divide-y divide-border text-xs overflow-hidden">
        <div className="px-5 py-3.5 flex items-center justify-between">
          <span className="font-medium text-foreground">Gmail &amp; Calendar</span>
          <span className="text-muted-foreground">Built-in</span>
        </div>
        <div className="px-5 py-3.5 flex items-center justify-between">
          <span className="font-medium text-foreground">GitHub</span>
          <span className="text-muted-foreground">Built-in</span>
        </div>
        <div className="px-5 py-3.5 flex items-center justify-between">
          <span className="font-medium text-foreground">Workspace Files</span>
          <span className="text-muted-foreground">Built-in</span>
        </div>
        {openshell && (
          <div className="px-5 py-3.5 flex items-center justify-between">
            <span className="font-medium text-foreground">Shell Sandbox</span>
            <span className="text-muted-foreground">
              {openshell.healthy ? "Connected" : "Local"}
            </span>
          </div>
        )}
        {fxRuntime && (
          <div className="px-5 py-3.5 flex items-center justify-between">
            <span className="font-medium text-foreground">Agent Engine</span>
            <span className="text-muted-foreground">{fxRuntime.model}</span>
          </div>
        )}
      </Card>

      {/* Editable Tool Permissions Matrix */}
      <Card className="overflow-hidden">
        <Collapsible open={showTools} onOpenChange={setShowTools}>
          <CollapsibleTrigger className="w-full px-5 py-3.5 flex items-center justify-between gap-2 text-xs font-semibold text-foreground hover:bg-muted/30 transition-colors cursor-pointer">
            <div className="flex items-center gap-2">
              <span>Tool permissions ({tools.length})</span>
              {overriddenCount > 0 && (
                <span className="font-normal text-muted-foreground">
                  · {overriddenCount} custom
                </span>
              )}
            </div>
            {showTools ? (
              <ChevronDown className="w-4 h-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            )}
          </CollapsibleTrigger>

          <CollapsibleContent>
            <div className="border-t border-border px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  type="text"
                  value={toolSearch}
                  onChange={(e) => setToolSearch(e.target.value)}
                  placeholder="Filter tools…"
                  aria-label="Filter tools"
                  className="pl-8 h-8 text-xs"
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Choose whether each tool runs automatically, asks for a tap, or requires passkey/code.
              </p>
            </div>

            <div className="border-t border-border overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2.5 px-4 font-medium">Action</th>
                    <th className="py-2.5 px-4 font-medium">Approval requirement</th>
                    <th className="py-2.5 px-4 font-medium">After external read</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredTools.map((t) => {
                    const busy = savingTool === t.name;
                    return (
                      <tr key={t.name} className="hover:bg-muted/20 transition-colors">
                        <td className="py-2.5 px-4 align-middle">
                          <div className="font-mono text-foreground">{t.name}</div>
                          {t.description && (
                            <div className="text-[11px] text-muted-foreground line-clamp-1 max-w-xs mt-0.5">
                              {t.description}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 align-middle">
                          <div className="inline-flex items-center gap-1.5">
                            <div
                              role="group"
                              aria-label={`Approval tier for ${t.name}`}
                              className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5"
                            >
                              {TIER_OPTIONS.map((opt) => {
                                const selected = t.baseTier === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      if (!selected) {
                                        void handleUpdateToolTier(t.name, opt.value);
                                      }
                                    }}
                                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                                      selected
                                        ? "bg-card text-foreground shadow-xs border border-border"
                                        : "text-muted-foreground hover:text-foreground border border-transparent"
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                            {t.overridden && (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                disabled={busy}
                                onClick={() => void handleUpdateToolTier(t.name, null)}
                                title="Reset to default"
                                aria-label={`Reset ${t.name} to default`}
                                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </Button>
                            )}
                          </div>
                        </td>
                        <td
                          className={`py-2.5 px-4 align-middle whitespace-nowrap ${
                            t.blockedWhenTainted
                              ? "text-destructive font-medium"
                              : "text-muted-foreground"
                          }`}
                        >
                          {t.blockedWhenTainted ? "Blocked" : approvalLabel(t.taintedTier)}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredTools.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-8 px-4 text-center text-muted-foreground">
                        No tools match &ldquo;{toolSearch}&rdquo;.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Card>
    </div>
  );
}
