import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  Loader2,
  Monitor,
  PauseOctagon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  Timer,
  Trash2,
  X
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { WorkflowRunRecord, WorkingTurnState } from "../shared/types";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  SquarePaddingRightIcon,
  Switch
} from "./ui";

export interface StepTraceEntry {
  id: string;
  tool: string;
  executionLayer: number;
  status: "running" | "ok" | "error";
  startedAt: number;
  durationMs?: number;
  args: Record<string, unknown>;
  resultPreview?: string;
  error?: string;
}

export interface ScreenPeekState {
  activeWindow: string;
  resolution: string;
  capturedAt: string;
  targetLabel?: string;
  targetX?: number;
  targetY?: number;
  sensitivePaused?: { tool: string; matchedPattern: string } | null;
}

interface InspectorPaneProps {
  turnActive: boolean;
  workingTurn?: WorkingTurnState | null;
  steps: StepTraceEntry[];
  screenPeek: ScreenPeekState | null;
  onClose?: () => void;
  onClearScreenPeek?: () => void;
  onPauseTakeOver: () => Promise<void>;
  onSteerSkip: (toolName: string) => Promise<void>;
  onRetryStep: (step: StepTraceEntry) => Promise<void>;
}

const SCREEN_EXPIRY_SECONDS = 60;

const FRIENDLY_STEP_NAMES: Record<string, string> = {
  "gmail.list_messages": "Check inbox",
  "gmail.get_message": "Read email",
  "gmail.create_draft": "Save draft",
  "gmail.send_email": "Send email",
  "calendar.list_events": "Check calendar",
  "calendar.create_event": "Create event",
  "github.list_issues": "Check GitHub",
  "github.get_pr": "Inspect pull request",
  "github.create_branch": "Create branch",
  "github.merge_pull_request": "Merge pull request",
  "workspace.list_files": "List files",
  "workspace.read_file": "Read file",
  "workspace.search_files": "Search files",
  "workspace.write_file": "Save file",
  "workspace.delete_file": "Delete file",
  "shell.exec": "Run command",
  "computer.screenshot": "Capture screen",
  "computer.click": "Click on screen",
  "browser.fetch": "Fetch web page"
};

function friendlyToolName(tool: string): string {
  return (
    FRIENDLY_STEP_NAMES[tool] ??
    tool
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function formatDuration(ms?: number): string {
  if (typeof ms !== "number") return "…";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
}

export function InspectorPane({
  turnActive,
  workingTurn,
  steps,
  screenPeek,
  onClose,
  onClearScreenPeek,
  onPauseTakeOver,
  onSteerSkip,
  onRetryStep
}: InspectorPaneProps) {
  const [blurScreen, setBlurScreen] = useState(false);
  const [autoExpire, setAutoExpire] = useState(true);
  const [screenSecondsLeft, setScreenSecondsLeft] = useState<number>(SCREEN_EXPIRY_SECONDS);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recentRuns, setRecentRuns] = useState<WorkflowRunRecord[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);

  const loadRecentRuns = useCallback(async () => {
    setLoadingRuns(true);
    try {
      const data = await apiFetch<{ runs: WorkflowRunRecord[] }>("/api/workflows");
      setRecentRuns((data.runs ?? []).slice(0, 6));
    } catch {
      // ignore offline
    } finally {
      setLoadingRuns(false);
    }
  }, []);

  useEffect(() => {
    void loadRecentRuns();
  }, [loadRecentRuns, turnActive]);

  // Live elapsed timer for the active turn
  useEffect(() => {
    if (!turnActive) {
      setElapsedSeconds(0);
      return;
    }
    const anchor = workingTurn?.startedAt ?? steps[0]?.startedAt ?? Date.now();
    const update = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - anchor) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [turnActive, workingTurn?.startedAt, steps]);

  // Countdown for Screen Preview auto-expiry
  useEffect(() => {
    if (!screenPeek) {
      setScreenSecondsLeft(SCREEN_EXPIRY_SECONDS);
      return;
    }
    const capturedMs = Date.parse(screenPeek.capturedAt) || Date.now();
    const computeRemaining = () => {
      const elapsed = Math.floor((Date.now() - capturedMs) / 1000);
      return Math.max(0, SCREEN_EXPIRY_SECONDS - elapsed);
    };
    setScreenSecondsLeft(computeRemaining());
    if (!autoExpire) return;
    const id = window.setInterval(() => {
      setScreenSecondsLeft(computeRemaining());
    }, 1000);
    return () => window.clearInterval(id);
  }, [screenPeek, autoExpire]);

  const screenExpired = Boolean(screenPeek && autoExpire && screenSecondsLeft === 0);

  const completedCount = steps.filter((s) => s.status === "ok").length;
  const errorCount = steps.filter((s) => s.status === "error").length;

  const normalizedX =
    typeof screenPeek?.targetX === "number"
      ? Math.min(92, Math.max(8, Math.round((screenPeek.targetX / 2560) * 100)))
      : 50;
  const normalizedY =
    typeof screenPeek?.targetY === "number"
      ? Math.min(88, Math.max(12, Math.round((screenPeek.targetY / 1440) * 100)))
      : 50;

  return (
    <aside className="w-80 xl:w-96 shrink-0 border-l border-border bg-card flex flex-col h-full overflow-hidden">
      <div className="h-14 px-4 flex items-center justify-between border-b border-border shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-foreground">Activity</span>
          {turnActive && (
            <span className="text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400 flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              {formatElapsed(elapsedSeconds)}
            </span>
          )}
        </div>
        {onClose && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Collapse activity"
            title="Collapse activity"
            className="text-muted-foreground hover:text-foreground"
          >
            <SquarePaddingRightIcon className="w-4 h-4" />
          </Button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Live Run Summary Strip */}
        {(turnActive || workingTurn?.tainted) && (
          <section className="rounded-xl border border-border bg-muted/40 p-3 space-y-2.5 animate-fade-in">
            {turnActive && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">
                  Running task
                </span>
                <span className="font-mono tabular-nums text-[11px] text-muted-foreground">
                  {completedCount}/{steps.length} steps
                </span>
              </div>
            )}

            {workingTurn?.tainted && (
              <div className="flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-200">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>External content read — sensitive actions require passkey or code.</span>
              </div>
            )}

            {turnActive && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void onPauseTakeOver()}
                className="w-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <PauseOctagon className="w-3.5 h-3.5" />
                Pause &amp; Take Over
              </Button>
            )}
          </section>
        )}

        {/* Screen Preview with Auto-Expire */}
        {screenPeek && (
          <section className="space-y-2.5 animate-fade-in">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-muted-foreground" />
                Screen preview
              </span>
              <div className="flex items-center gap-1">
                {!screenExpired && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setBlurScreen((b) => !b)}
                    className="h-7 px-2 text-[11px] text-muted-foreground"
                  >
                    {blurScreen ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    {blurScreen ? "Show" : "Blur"}
                  </Button>
                )}
                {onClearScreenPeek && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={onClearScreenPeek}
                    aria-label="Clear screen preview"
                    title="Clear screen preview"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="w-3 h-3" />
                  </Button>
                )}
              </div>
            </div>

            {screenPeek.sensitivePaused ? (
              <div className="rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/35 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  Paused for your input
                </div>
                <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                  Finish entering your password or 2FA code directly on your screen.
                </p>
              </div>
            ) : screenExpired ? (
              <div className="rounded-xl border border-border bg-muted/40 p-4 text-center space-y-2">
                <Timer className="w-4 h-4 text-muted-foreground mx-auto" />
                <div className="text-xs font-medium text-foreground">
                  Screen preview expired
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Hidden automatically after 60s for privacy.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setAutoExpire(false)}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    Reveal
                  </Button>
                  {onClearScreenPeek && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={onClearScreenPeek}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      Dismiss
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-slate-950 text-slate-200 overflow-hidden">
                <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="truncate">{screenPeek.activeWindow}</span>
                  {autoExpire && (
                    <span className="font-mono tabular-nums shrink-0 text-slate-400">
                      {screenSecondsLeft}s
                    </span>
                  )}
                </div>

                <div
                  className={`relative h-32 p-3 flex flex-col justify-between transition-[filter] duration-200 ${
                    blurScreen ? "blur-md select-none" : ""
                  }`}
                >
                  <div className="grid grid-cols-3 gap-2 opacity-20 pointer-events-none">
                    <div className="h-7 rounded bg-slate-700" />
                    <div className="col-span-2 h-7 rounded bg-slate-700" />
                    <div className="col-span-2 h-12 rounded bg-slate-800" />
                    <div className="h-12 rounded bg-slate-800" />
                  </div>

                  {screenPeek.targetLabel && (
                    <div
                      style={{ left: `${normalizedX}%`, top: `${normalizedY}%` }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center pointer-events-none"
                    >
                      <Crosshair className="w-6 h-6 text-red-400" />
                      <span className="mt-1 px-2 py-0.5 rounded bg-red-600 text-[10px] text-white whitespace-nowrap shadow">
                        {screenPeek.targetLabel}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
              <label htmlFor="screen-auto-expire" className="cursor-pointer select-none">
                Auto-expire preview (60s)
              </label>
              <Switch
                id="screen-auto-expire"
                checked={autoExpire}
                onCheckedChange={(checked) => setAutoExpire(checked)}
              />
            </div>
          </section>
        )}

        {/* Live Run Timeline */}
        <section className={`space-y-3 ${screenPeek ? "pt-4 border-t border-border" : ""}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              Run timeline
            </span>
            {steps.length > 0 && (
              <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                {errorCount > 0 ? `${errorCount} failed · ` : ""}
                {steps.length} {steps.length === 1 ? "step" : "steps"}
              </span>
            )}
          </div>

          {steps.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-3.5 py-4 text-xs text-muted-foreground">
              {turnActive
                ? "Waiting for the first step…"
                : "Steps appear here live whenever your assistant runs tools."}
            </div>
          ) : (
            <div className="relative pl-4 space-y-2.5 before:absolute before:left-[6px] before:top-2 before:bottom-2 before:w-px before:bg-border">
              {steps.map((step) => {
                const expanded = expandedStepId === step.id;
                return (
                  <div key={step.id} className="relative animate-step-enter">
                    {/* Timeline node */}
                    <span
                      className={`absolute -left-4 top-2.5 w-3 h-3 rounded-full border-2 border-card flex items-center justify-center ${
                        step.status === "running"
                          ? "bg-amber-500"
                          : step.status === "ok"
                            ? "bg-emerald-500"
                            : "bg-destructive"
                      }`}
                    />

                    <div className="rounded-xl border border-border bg-muted/35 overflow-hidden text-xs">
                      <Collapsible
                        open={expanded}
                        onOpenChange={(open) => setExpandedStepId(open ? step.id : null)}
                      >
                        <CollapsibleTrigger className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-muted/60 transition-colors cursor-pointer">
                          <span className="flex items-center gap-2 min-w-0">
                            {step.status === "running" ? (
                              <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
                            ) : step.status === "ok" ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <X className="w-3.5 h-3.5 text-destructive shrink-0" />
                            )}
                            <span className="font-medium text-foreground truncate">
                              {friendlyToolName(step.tool)}
                            </span>
                          </span>

                          <span className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-[11px] text-muted-foreground">
                            {formatDuration(step.durationMs)}
                            {expanded ? (
                              <ChevronDown className="w-3 h-3" />
                            ) : (
                              <ChevronRight className="w-3 h-3" />
                            )}
                          </span>
                        </CollapsibleTrigger>

                        <CollapsibleContent>
                          <div className="px-3 pb-3 pt-2 border-t border-border space-y-2">
                            <div className="text-[11px] font-mono text-muted-foreground">
                              {step.tool}
                            </div>

                            <div>
                              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">
                                Input
                              </div>
                              <pre className="p-2 rounded-lg bg-card border border-border text-[11px] font-mono text-foreground overflow-x-auto max-h-28 overflow-y-auto whitespace-pre-wrap break-words">
                                {JSON.stringify(step.args, null, 2)}
                              </pre>
                            </div>

                            {(step.resultPreview || step.error) && (
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">
                                  {step.error ? "Error" : "Output"}
                                </div>
                                <pre
                                  className={`p-2 rounded-lg border text-[11px] font-mono overflow-x-auto max-h-32 overflow-y-auto whitespace-pre-wrap break-words ${
                                    step.error
                                      ? "bg-destructive/5 border-destructive/30 text-destructive"
                                      : "bg-card border-border text-muted-foreground"
                                  }`}
                                >
                                  {step.error ?? step.resultPreview}
                                </pre>
                              </div>
                            )}

                            {(step.status === "running" || step.status === "error") && (
                              <div className="flex items-center gap-2 pt-1">
                                {step.status === "running" && turnActive && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void onSteerSkip(step.tool)}
                                    className="h-7 px-2.5 text-[11px]"
                                  >
                                    <SkipForward className="w-3 h-3" />
                                    Skip
                                  </Button>
                                )}
                                {step.status === "error" && !turnActive && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void onRetryStep(step)}
                                    className="h-7 px-2.5 text-[11px]"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Retry
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Runs History */}
        <section className="pt-4 border-t border-border space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-muted-foreground" />
              Recent runs
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => void loadRecentRuns()}
              disabled={loadingRuns}
              aria-label="Refresh recent runs"
              title="Refresh recent runs"
              className="h-7 w-7 text-muted-foreground"
            >
              <RefreshCw className={`w-3 h-3 ${loadingRuns ? "animate-spin" : ""}`} />
            </Button>
          </div>

          {recentRuns.length === 0 ? (
            <p className="text-xs text-muted-foreground">No recent workflow runs yet.</p>
          ) : (
            <div className="space-y-1.5">
              {recentRuns.map((run) => (
                <div
                  key={run.id}
                  className="rounded-lg border border-border bg-muted/25 px-3 py-2 space-y-0.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground truncate">
                      {run.workflowName}
                    </span>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${
                        run.status === "completed"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : run.status === "failed" || run.status === "aborted"
                            ? "text-destructive"
                            : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {run.status === "completed"
                        ? "Done"
                        : run.status === "running"
                          ? "Running"
                          : run.status === "aborted"
                            ? "Stopped"
                            : "Failed"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate">{run.summary || run.trigger}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {formatRelativeTime(run.startedAt)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
