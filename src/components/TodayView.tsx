import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Calendar,
  Clock,
  FileText,
  GitPullRequest,
  Loader2,
  Mail,
  MessageSquarePlus,
  Mic,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { WorkspaceUserSummary } from "../lib/googleWorkspace";
import type {
  PendingApproval,
  PromptDocumentAttachment,
  ScheduledJob,
  WorkflowRunRecord,
  WorkspaceFileEntry
} from "../shared/types";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { Button, Card, CardContent, CardHeader, CardTitle, Separator, toast } from "./ui";

interface TodaySnapshot {
  googleConnected: boolean;
  googleError: string | null;
  calendarEvents: Array<{
    id: string;
    summary: string;
    start: string;
    end: string;
    location?: string;
  }>;
  gmailMessages: Array<{
    id: string;
    from: string;
    subject: string;
    date: string;
    snippet: string;
  }>;
  githubConfigured: boolean;
  githubRepo: string;
  githubItems: Array<{
    number: number;
    title: string;
    isPr: boolean;
    state: string;
    updatedAt: string;
    url: string;
  }>;
  approvals: PendingApproval[];
  jobs: ScheduledJob[];
  recentRuns: WorkflowRunRecord[];
  workspaceFiles: WorkspaceFileEntry[];
}

interface TodayViewProps {
  approvals: PendingApproval[];
  turnActive: boolean;
  workspaceUser: WorkspaceUserSummary | null;
  workspaceSigningIn: boolean;
  workspaceNotice: string | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onOpenApprovals: () => void;
  onOpenActivity: (tab?: "workflows" | "workspace", filePath?: string) => void;
  onAttachFileToConsole: (doc: PromptDocumentAttachment, suggestedPrompt: string) => void;
  onLaunchPrompt: (prompt: string, workflowId?: string) => Promise<void>;
  onOpenVoiceChat: () => void;
}

function greetingForHour(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function formatEventTime(raw: string): string {
  if (!raw) return "All day";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString([], {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function guessMimeFromName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".html")) return "text/html";
  if (lower.endsWith(".css")) return "text/css";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "text/yaml";
  return "text/plain";
}

export function TodayView({
  approvals,
  turnActive,
  workspaceUser,
  workspaceSigningIn,
  workspaceNotice,
  onGoogleSignIn,
  onGoogleSignOut,
  onOpenApprovals,
  onOpenActivity,
  onAttachFileToConsole,
  onLaunchPrompt,
  onOpenVoiceChat
}: TodayViewProps) {
  const [snapshot, setSnapshot] = useState<TodaySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [attachingFile, setAttachingFile] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<TodaySnapshot>("/api/today");
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh today's view.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, workspaceUser?.email]);

  const handleRunJobNow = async (job: ScheduledJob) => {
    setRunningJobId(job.id);
    try {
      await apiFetch(`/api/scheduler/${job.id}/run`, { method: "POST" });
      toast(`Started ${job.name}`);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start workflow.");
    } finally {
      setRunningJobId(null);
    }
  };

  const handleAskFile = async (filePath: string) => {
    setAttachingFile(filePath);
    try {
      const data = await apiFetch<{
        file: { path: string; content: string; sizeBytes: number };
      }>(`/api/workspace/file?path=${encodeURIComponent(filePath)}`);
      onAttachFileToConsole(
        {
          name: data.file.path,
          mimeType: guessMimeFromName(data.file.path),
          encoding: "utf8",
          content: data.file.content,
          sizeBytes: data.file.sizeBytes
        },
        `Review "${data.file.path}" and summarize key points or next actions.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open file.");
    } finally {
      setAttachingFile(null);
    }
  };

  const dateLabel = new Date().toLocaleDateString([], {
    weekday: "long",
    month: "long",
    day: "numeric"
  });

  const activeJobsCount = snapshot?.jobs.filter((j) => j.enabled).length ?? 0;

  return (
    <div className="max-w-5xl mx-auto w-full px-5 sm:px-6 py-7 space-y-7">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground">{dateLabel}</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground mt-0.5">
            {greetingForHour()}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {workspaceUser ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void onGoogleSignOut()}
            >
              {workspaceUser.email ?? "Google connected"} · Sign out
            </Button>
          ) : (
            <GoogleSignInButton
              onClick={() => void onGoogleSignIn()}
              loading={workspaceSigningIn}
              label="Connect Google"
            />
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadSnapshot()}
            aria-label="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {(error || workspaceNotice || snapshot?.googleError) && (
        <div className="text-xs text-amber-700 dark:text-amber-400">
          {error || workspaceNotice || snapshot?.googleError}
        </div>
      )}

      {/* Waiting Approvals Banner */}
      {approvals.length > 0 && (
        <Card className="border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/25 p-4 flex flex-wrap items-center justify-between gap-3 animate-message-in">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="text-sm font-semibold text-foreground">
              {approvals.length} action{approvals.length === 1 ? "" : "s"} waiting for your approval
            </div>
          </div>
          <Button size="sm" onClick={onOpenApprovals}>
            Review
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </Card>
      )}

      {/* Quick Actions */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Button
          variant="outline"
          disabled={turnActive}
          onClick={() =>
            void onLaunchPrompt(
              "Run my Morning Briefing: list my recent unread Gmail message headers, list my upcoming Google Calendar events for the next 3 days, and list open GitHub issues/PRs in my configured repository, then give me a concise executive briefing in Markdown.",
              "morning_briefing"
            )
          }
          className="h-auto w-full flex-col items-stretch justify-start gap-1 p-4 text-left whitespace-normal rounded-xl"
        >
          <div className="flex items-center justify-between text-sm font-semibold text-foreground">
            <span>Morning Briefing</span>
            <Play className="w-3.5 h-3.5 text-muted-foreground" />
          </div>
          <p className="text-xs font-normal text-muted-foreground">
            Inbox, calendar, and PR summary
          </p>
        </Button>

        <Button
          variant="outline"
          disabled={turnActive}
          onClick={() =>
            void onLaunchPrompt(
              "List my unread Gmail messages, read the most recent one, and create a concise Gmail draft reply for my review. Always draft first and never send.",
              "draft_first_email"
            )
          }
          className="h-auto w-full flex-col items-stretch justify-start gap-1 p-4 text-left whitespace-normal rounded-xl"
        >
          <div className="flex items-center justify-between text-sm font-semibold text-foreground">
            <span>Draft Replies</span>
            <Mail className="w-3.5 h-3.5 text-muted-foreground" />
          </div>
          <p className="text-xs font-normal text-muted-foreground">
            Prepare email drafts to review
          </p>
        </Button>

        <Button
          variant="outline"
          disabled={turnActive}
          onClick={() =>
            void onLaunchPrompt(
              "Run a PR Readiness Check: list open pull requests in my configured GitHub repository, inspect the most recently updated open PR if any exist, and summarize whether it is ready to merge. Never merge without my approval.",
              "pr_readiness"
            )
          }
          className="h-auto w-full flex-col items-stretch justify-start gap-1 p-4 text-left whitespace-normal rounded-xl"
        >
          <div className="flex items-center justify-between text-sm font-semibold text-foreground">
            <span>Check Pull Requests</span>
            <GitPullRequest className="w-3.5 h-3.5 text-muted-foreground" />
          </div>
          <p className="text-xs font-normal text-muted-foreground">
            Review open PRs and status
          </p>
        </Button>

        <Button
          variant="outline"
          onClick={onOpenVoiceChat}
          className="h-auto w-full flex-col items-stretch justify-start gap-1 p-4 text-left whitespace-normal rounded-xl"
        >
          <div className="flex items-center justify-between text-sm font-semibold text-foreground">
            <span>Voice Command</span>
            <Mic className="w-3.5 h-3.5 text-muted-foreground" />
          </div>
          <p className="text-xs font-normal text-muted-foreground">
            Speak a task in Chat
          </p>
        </Button>
      </section>

      {/* Live Overview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Calendar & Inbox */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Calendar &amp; Inbox</CardTitle>
          </CardHeader>
          <CardContent>
            {!snapshot?.googleConnected ? (
              <div className="py-1 space-y-3">
                <p className="text-xs text-muted-foreground">
                  Connect Google to view your schedule and unread emails.
                </p>
                <GoogleSignInButton
                  onClick={() => void onGoogleSignIn()}
                  loading={workspaceSigningIn}
                  label="Sign in with Google"
                />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Calendar className="w-3.5 h-3.5" />
                    Upcoming ({snapshot.calendarEvents.length})
                  </div>
                  {snapshot.calendarEvents.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Nothing scheduled for the next 3 days.
                    </p>
                  ) : (
                    <div className="divide-y divide-border">
                      {snapshot.calendarEvents.map((ev) => (
                        <div
                          key={ev.id}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-foreground truncate">
                              {ev.summary}
                            </div>
                            <div className="font-mono tabular-nums text-[11px] text-muted-foreground mt-0.5">
                              {formatEventTime(ev.start)}
                            </div>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={turnActive}
                            onClick={() =>
                              void onLaunchPrompt(
                                `Prepare a concise meeting brief for "${ev.summary}" (${formatEventTime(ev.start)}). Check relevant unread emails and workspace notes for context.`
                              )
                            }
                            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0"
                          >
                            <Sparkles className="w-3 h-3" />
                            Prep
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <Separator />

                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Mail className="w-3.5 h-3.5" />
                    Unread ({snapshot.gmailMessages.length})
                  </div>
                  {snapshot.gmailMessages.length === 0 ? (
                    <p className="text-xs text-muted-foreground">All caught up.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {snapshot.gmailMessages.map((m) => (
                        <div
                          key={m.id}
                          className="py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-medium text-foreground truncate">{m.subject}</div>
                            <div className="text-muted-foreground truncate">{m.from}</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={turnActive}
                              onClick={() =>
                                void onLaunchPrompt(
                                  `Read Gmail message "${m.subject}" from ${m.from} (ID: ${m.id}) and give me a concise 3-bullet summary with any action items.`
                                )
                              }
                              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                            >
                              Summary
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={turnActive}
                              onClick={() =>
                                void onLaunchPrompt(
                                  `Read Gmail message "${m.subject}" from ${m.from} (ID: ${m.id}) and create a concise Gmail draft reply for my review. Always draft first and never send.`,
                                  "draft_first_email"
                                )
                              }
                              className="h-7 px-2.5 text-xs"
                            >
                              Draft
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* GitHub */}
        <Card>
          <CardHeader className="pb-3 flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle>GitHub</CardTitle>
            {snapshot?.githubConfigured && (
              <span className="text-xs font-mono text-muted-foreground truncate">
                {snapshot.githubRepo}
              </span>
            )}
          </CardHeader>
          <CardContent>
            {!snapshot?.githubConfigured ? (
              <p className="text-xs text-muted-foreground py-1">
                No GitHub token connected yet.
              </p>
            ) : snapshot.githubItems.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1">
                No open pull requests or issues.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {snapshot.githubItems.map((item) => (
                  <div
                    key={item.number}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1 group"
                    >
                      <div className="truncate text-foreground font-medium group-hover:underline">
                        <span className="font-mono text-muted-foreground mr-1.5">
                          {item.isPr ? "PR" : "#"}
                          {item.number}
                        </span>
                        {item.title}
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-muted-foreground mt-0.5">
                        Updated {new Date(item.updatedAt).toLocaleDateString()}
                      </div>
                    </a>

                    <Button
                      variant="outline"
                      size="sm"
                      disabled={turnActive}
                      onClick={() =>
                        void onLaunchPrompt(
                          item.isPr
                            ? `Inspect pull request #${item.number} ("${item.title}") in ${snapshot.githubRepo} and summarize whether it is ready to merge, flagging any blockers. Never merge without my approval.`
                            : `Inspect GitHub issue #${item.number} ("${item.title}") in ${snapshot.githubRepo} and suggest next steps or a quick fix plan.`,
                          item.isPr ? "pr_readiness" : undefined
                        )
                      }
                      className="h-7 px-2.5 text-xs shrink-0"
                    >
                      {item.isPr ? "Review" : "Triage"}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Schedules */}
        <Card>
          <CardHeader className="pb-3 flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle>Schedules</CardTitle>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenActivity("workflows")}
              className="h-7 px-2 text-xs text-muted-foreground"
            >
              Manage ({activeJobsCount} on)
            </Button>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-border">
              {(snapshot?.jobs ?? []).slice(0, 5).map((job) => (
                <div
                  key={job.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-foreground truncate">{job.name}</div>
                    <div className="text-muted-foreground flex items-center gap-1.5 mt-0.5">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>{job.cronLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          job.enabled
                            ? "text-emerald-700 dark:text-emerald-400 font-medium"
                            : "text-muted-foreground"
                        }
                      >
                        {job.enabled ? "On" : "Paused"}
                      </span>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={turnActive || runningJobId === job.id}
                    onClick={() => void handleRunJobNow(job)}
                    className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground shrink-0"
                  >
                    {runningJobId === job.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                    Run
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Files */}
        <Card>
          <CardHeader className="pb-3 flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle>Files</CardTitle>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenActivity("workspace")}
              className="h-7 px-2 text-xs text-muted-foreground"
            >
              Open all
            </Button>
          </CardHeader>
          <CardContent>
            {(snapshot?.workspaceFiles ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">No files yet.</p>
            ) : (
              <div className="divide-y divide-border">
                {(snapshot?.workspaceFiles ?? []).map((f) => (
                  <div
                    key={f.path}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenActivity("workspace", f.path)}
                      className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left text-foreground hover:underline cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <span className="truncate font-medium">{f.path}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-muted-foreground shrink-0">
                        {(f.sizeBytes / 1024).toFixed(1)} KB
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={attachingFile === f.path}
                      onClick={() => void handleAskFile(f.path)}
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0"
                      title={`Ask about ${f.path} in Chat`}
                    >
                      {attachingFile === f.path ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <MessageSquarePlus className="w-3 h-3" />
                      )}
                      Ask
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
