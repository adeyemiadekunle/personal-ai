import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCheck,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { AuditEntry, PendingApproval, WorkingTurnState } from "../shared/types";
import { ApprovalCard } from "./ApprovalCard";
import {
  Button,
  Card,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast
} from "./ui";

interface ApprovalsQueueViewProps {
  approvals: PendingApproval[];
  workingTurn: WorkingTurnState | null;
  passkeysCount: number;
  totpEnabled: boolean;
  focusedActionId?: string | null;
  onNavigateSecurity: () => void;
}

const FRIENDLY_ACTION_NAMES: Record<string, string> = {
  "gmail.create_draft": "Save email draft",
  "gmail.send_email": "Send email",
  "calendar.create_event": "Create calendar event",
  "github.create_branch": "Create GitHub branch",
  "github.merge_pull_request": "Merge pull request",
  "workspace.write_file": "Save file",
  "workspace.delete_file": "Delete file",
  "shell.exec": "Run command",
  "computer.click": "Click on screen"
};

function friendlyToolLabel(tool?: string | null): string {
  if (!tool) return "Action";
  return (
    FRIENDLY_ACTION_NAMES[tool] ??
    tool
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function formatDecisionLabel(entry: AuditEntry): { label: string; tone: "ok" | "bad" | "warn" } {
  if (entry.event === "approval_granted" || entry.outcome === "ok") {
    return { label: "Approved", tone: "ok" };
  }
  if (entry.event === "approval_rejected" || entry.outcome === "denied") {
    return { label: "Rejected", tone: "bad" };
  }
  if (entry.event === "policy_blocked") {
    return { label: "Blocked", tone: "bad" };
  }
  if (entry.outcome === "escalated" || entry.event === "approval_requested") {
    return { label: "Escalated", tone: "warn" };
  }
  return { label: entry.outcome, tone: "warn" };
}

function extractTargetKey(approval: PendingApproval): string | null {
  const args = approval.args;
  if (typeof args.to === "string" && args.to.includes("@")) {
    return args.to.split("@")[1]?.toLowerCase() ?? null;
  }
  if (typeof args.repo === "string") {
    return args.repo.toLowerCase();
  }
  if (typeof args.path === "string") {
    return args.path.includes("/") ? args.path.split("/")[0] : "root";
  }
  return null;
}

export function ApprovalsQueueView({
  approvals,
  passkeysCount,
  totpEnabled,
  focusedActionId,
  onNavigateSecurity
}: ApprovalsQueueViewProps) {
  const [tab, setTab] = useState<"pending" | "recent">("pending");
  const [batchBusy, setBatchBusy] = useState(false);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await apiFetch<{ history: AuditEntry[] }>("/api/approvals/history");
      setHistory(res.history ?? []);
    } catch {
      // ignore offline
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "recent") {
      void loadHistory();
    }
  }, [tab, approvals.length, loadHistory]);

  const grouped = useMemo(() => {
    const map = new Map<string, PendingApproval[]>();
    for (const item of approvals) {
      const list = map.get(item.tool) ?? [];
      list.push(item);
      map.set(item.tool, list);
    }

    return Array.from(map.entries()).map(([tool, items]) => {
      const targetCounts = new Map<string, number>();
      for (const item of items) {
        const key = extractTargetKey(item);
        if (key) targetCounts.set(key, (targetCounts.get(key) ?? 0) + 1);
      }
      let majorityKey: string | null = null;
      let maxCount = 0;
      for (const [k, c] of targetCounts.entries()) {
        if (c > maxCount) {
          maxCount = c;
          majorityKey = k;
        }
      }

      return {
        tool,
        items: items.map((item) => {
          const key = extractTargetKey(item);
          const isOutlier =
            items.length >= 2 &&
            majorityKey !== null &&
            maxCount >= 1 &&
            key !== null &&
            key !== majorityKey;
          return {
            item,
            outlierNote: isOutlier
              ? `Different destination (${key}) than the other queued items.`
              : null
          };
        })
      };
    });
  }, [approvals]);

  // Only non-outlier, non-tainted Tier 1 (reversible) actions are eligible for batch approval
  const safeBatchIds = useMemo(() => {
    const ids: string[] = [];
    for (const group of grouped) {
      for (const { item, outlierNote } of group.items) {
        if (item.effectiveTier === 1 && !item.tainted && !outlierNote) {
          ids.push(item.actionId);
        }
      }
    }
    return ids;
  }, [grouped]);

  const handleBatchApprove = async () => {
    if (safeBatchIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        approvedIds: string[];
        skippedIds: string[];
      }>("/api/approvals/batch-approve", {
        method: "POST",
        body: JSON.stringify({ actionIds: safeBatchIds })
      });
      const count = res.approvedIds.length;
      if (count > 0) {
        toast.success(`Approved ${count} safe ${count === 1 ? "action" : "actions"}`);
      } else {
        toast.info("No eligible safe actions remained.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not approve actions.");
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto w-full px-5 sm:px-6 py-7 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight text-foreground">
          Approvals
        </h1>
        {approvals.length > 0 && (
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {approvals.length} waiting
          </span>
        )}
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as "pending" | "recent")}
        className="space-y-5"
      >
        <div className="flex items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="pending">
              Pending
              {approvals.length > 0 && (
                <span className="ml-1.5 font-mono tabular-nums text-[11px] opacity-80">
                  {approvals.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="recent">Recent</TabsTrigger>
          </TabsList>

          {tab === "recent" && (
            <Button
              variant="ghost"
              size="sm"
              disabled={loadingHistory}
              onClick={() => void loadHistory()}
              className="text-muted-foreground"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          )}
        </div>

        <TabsContent value="pending" className="space-y-5">
          {safeBatchIds.length >= 2 && (
            <Card className="p-4 flex flex-wrap items-center justify-between gap-3 bg-muted/35 animate-fade-in">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">
                  {safeBatchIds.length} reversible actions ready
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Passkey-gated, external-read, and outlier items stay separate for manual review.
                </p>
              </div>
              <Button
                size="sm"
                disabled={batchBusy}
                onClick={() => void handleBatchApprove()}
              >
                <CheckCheck className="w-3.5 h-3.5" />
                {batchBusy ? "Approving…" : `Approve all safe (${safeBatchIds.length})`}
              </Button>
            </Card>
          )}

          {approvals.length === 0 ? (
            <Card className="p-10 text-center space-y-2.5">
              <ShieldCheck className="w-7 h-7 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <h2 className="text-sm font-semibold text-foreground">
                All caught up
              </h2>
              <p className="text-xs text-muted-foreground">
                Nothing waiting for your approval.
              </p>
            </Card>
          ) : (
            <div className="space-y-6">
              {grouped.map((group) => (
                <section key={group.tool} className="space-y-3">
                  {group.items.map(({ item, outlierNote }) => (
                    <ApprovalCard
                      key={item.actionId}
                      approval={item}
                      passkeysCount={passkeysCount}
                      totpEnabled={totpEnabled}
                      highlighted={focusedActionId === item.actionId}
                      outlierNote={outlierNote}
                      onNavigateSecurity={onNavigateSecurity}
                    />
                  ))}
                </section>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="recent" className="space-y-3">
          {loadingHistory && history.length === 0 ? (
            <Card className="p-8 text-center text-xs text-muted-foreground">
              Loading recent decisions…
            </Card>
          ) : history.length === 0 ? (
            <Card className="p-10 text-center space-y-2">
              <Clock className="w-6 h-6 text-muted-foreground mx-auto" />
              <h2 className="text-sm font-semibold text-foreground">
                No past decisions yet
              </h2>
              <p className="text-xs text-muted-foreground">
                Approved, rejected, and blocked actions will appear here.
              </p>
            </Card>
          ) : (
            <Card className="divide-y divide-border overflow-hidden">
              {history.map((entry, idx) => {
                const status = formatDecisionLabel(entry);
                const when = new Date(entry.timestamp).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit"
                });

                return (
                  <div
                    key={entry.id ?? `${entry.timestamp}-${idx}`}
                    className="px-4 py-3 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {status.tone === "ok" ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : status.tone === "bad" ? (
                        <XCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-medium text-foreground flex flex-wrap items-center gap-2">
                          <span>{friendlyToolLabel(entry.tool)}</span>
                          <span
                            className={`text-[11px] font-medium ${
                              status.tone === "ok"
                                ? "text-emerald-700 dark:text-emerald-400"
                                : status.tone === "bad"
                                  ? "text-destructive"
                                  : "text-amber-700 dark:text-amber-400"
                            }`}
                          >
                            {status.label}
                          </span>
                        </div>
                        {entry.detail && (
                          <p className="text-[11px] text-muted-foreground break-words line-clamp-2">
                            {entry.detail}
                          </p>
                        )}
                      </div>
                    </div>

                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground whitespace-nowrap shrink-0">
                      {when}
                    </span>
                  </div>
                );
              })}
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
