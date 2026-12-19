import React, { useEffect, useMemo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileDown,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { ScheduledJob, WorkflowItem, WorkflowRunRecord } from "../shared/types";
import {
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Switch,
  Textarea,
  toast
} from "./ui";

interface WorkflowsViewProps {
  turnActive: boolean;
  onRunWorkflow: (workflowId: string, prompt: string) => Promise<void>;
  onOpenSavedFile?: (filePath: string) => void;
}

const SCHEDULE_PRESETS = [
  { label: "Manual", intervalMinutes: 0 },
  { label: "Every 15 min", intervalMinutes: 15 },
  { label: "Hourly", intervalMinutes: 60 },
  { label: "Every 4 hours", intervalMinutes: 240 },
  { label: "Daily", intervalMinutes: 1440 }
] as const;

type RunStatusFilter = "all" | "completed" | "running" | "failed";

function safeMarkdownUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url, "https://example.invalid");
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    ) {
      return url;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function buildReportPath(run: WorkflowRunRecord): string {
  const slug = run.workflowName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 36) || "workflow";
  const d = new Date(run.startedAt);
  const stamp = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
    "-",
    String(d.getHours()).padStart(2, "0"),
    String(d.getMinutes()).padStart(2, "0")
  ].join("");
  return `reports/${slug}-${stamp}.md`;
}

export function WorkflowsView({
  turnActive,
  onRunWorkflow,
  onOpenSavedFile
}: WorkflowsViewProps) {
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  const [runs, setRuns] = useState<WorkflowRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Run History Filters & Actions
  const [runQuery, setRunQuery] = useState("");
  const [runStatusFilter, setRunStatusFilter] = useState<RunStatusFilter>("all");
  const [copiedRunId, setCopiedRunId] = useState<string | null>(null);
  const [savingRunId, setSavingRunId] = useState<string | null>(null);

  // Create / Edit / Clone Dialog
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formSummary, setFormSummary] = useState("");
  const [formPrompt, setFormPrompt] = useState("");
  const [formInterval, setFormInterval] = useState<number>(60);
  const [formEnabled, setFormEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const data = await apiFetch<{
        workflows: WorkflowItem[];
        jobs: ScheduledJob[];
        runs: WorkflowRunRecord[];
      }>("/api/workflows");
      setWorkflows(data.workflows);
      setJobs(data.jobs);
      setRuns(data.runs ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load workflows.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filteredRuns = useMemo(() => {
    const q = runQuery.trim().toLowerCase();
    return runs.filter((run) => {
      if (runStatusFilter === "completed" && run.status !== "completed") return false;
      if (runStatusFilter === "running" && run.status !== "running") return false;
      if (
        runStatusFilter === "failed" &&
        run.status !== "failed" &&
        run.status !== "aborted"
      ) {
        return false;
      }
      if (!q) return true;
      return (
        run.workflowName.toLowerCase().includes(q) ||
        run.summary.toLowerCase().includes(q)
      );
    });
  }, [runs, runQuery, runStatusFilter]);

  const openCreateEditor = () => {
    setEditingId(null);
    setFormName("");
    setFormSummary("");
    setFormPrompt("");
    setFormInterval(60);
    setFormEnabled(true);
    setEditorOpen(true);
  };

  const openEditEditor = (wf: WorkflowItem) => {
    setEditingId(wf.id);
    setFormName(wf.name);
    setFormSummary(wf.summary);
    setFormPrompt(wf.defaultPrompt);
    setFormInterval(wf.intervalMinutes ?? 0);
    setFormEnabled(wf.enabled ?? true);
    setEditorOpen(true);
  };

  const openCloneEditor = (wf: WorkflowItem) => {
    setEditingId(null);
    setFormName(`${wf.name} (Copy)`);
    setFormSummary(wf.summary);
    setFormPrompt(wf.defaultPrompt);
    setFormInterval(wf.intervalMinutes ?? 0);
    setFormEnabled(true);
    setEditorOpen(true);
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formPrompt.trim()) return;
    setSaving(true);
    setError(null);
    const preset =
      SCHEDULE_PRESETS.find((p) => p.intervalMinutes === formInterval) ?? SCHEDULE_PRESETS[0];

    try {
      const payload = {
        name: formName.trim(),
        summary: formSummary.trim() || "Custom workflow",
        prompt: formPrompt.trim(),
        scheduleLabel: preset.label,
        intervalMinutes: formInterval > 0 ? formInterval : null,
        enabled: formInterval > 0 ? formEnabled : false
      };

      if (editingId) {
        await apiFetch(`/api/workflows/${editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload)
        });
        toast.success("Workflow updated");
      } else {
        await apiFetch("/api/workflows", {
          method: "POST",
          body: JSON.stringify(payload)
        });
        toast.success("Workflow created");
      }
      setEditorOpen(false);
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save workflow.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWorkflow = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/api/workflows/${id}`, { method: "DELETE" });
      setConfirmDeleteId(null);
      toast.success("Workflow deleted");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete workflow.");
    }
  };

  const handleToggleJob = async (job: ScheduledJob, nextEnabled: boolean) => {
    try {
      const res = await apiFetch<{ ok: boolean; jobs: ScheduledJob[] }>(
        `/api/scheduler/${job.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ enabled: nextEnabled })
        }
      );
      setJobs(res.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update schedule.");
    }
  };

  const handleRunJobNow = async (job: ScheduledJob) => {
    setError(null);
    try {
      await apiFetch(`/api/scheduler/${job.id}/run`, { method: "POST" });
      toast(`Started ${job.name}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start workflow.");
    }
  };

  const handleCopyRun = async (run: WorkflowRunRecord) => {
    if (!run.summary) return;
    try {
      await navigator.clipboard.writeText(run.summary);
      setCopiedRunId(run.id);
      window.setTimeout(() => setCopiedRunId((curr) => (curr === run.id ? null : curr)), 1800);
    } catch {
      toast.error("Could not copy output");
    }
  };

  const handleSaveRunToFile = async (run: WorkflowRunRecord) => {
    if (!run.summary || savingRunId) return;
    setSavingRunId(run.id);
    const filePath = buildReportPath(run);
    const markdown = [
      `# ${run.workflowName}`,
      "",
      `_Run on ${new Date(run.startedAt).toLocaleString()} · Status: ${run.status}_`,
      "",
      run.summary
    ].join("\n");

    try {
      await apiFetch("/api/workspace/file", {
        method: "PUT",
        body: JSON.stringify({ path: filePath, content: markdown })
      });
      toast.success(`Saved to ${filePath}`, {
        action: onOpenSavedFile
          ? {
              label: "Open",
              onClick: () => onOpenSavedFile(filePath)
            }
          : undefined
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save report.");
    } finally {
      setSavingRunId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto w-full px-5 sm:px-6 py-6 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-tight text-foreground">
          Workflows
        </h1>

        <div className="flex items-center gap-2 shrink-0">
          <Button size="sm" onClick={openCreateEditor}>
            <Plus className="w-3.5 h-3.5" />
            New Workflow
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => void load()}
            aria-label="Refresh"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      {/* Create / Edit / Clone Dialog */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit workflow" : "New workflow"}</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSaveWorkflow} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="wf-name" className="text-xs">
                  Name
                </Label>
                <Input
                  id="wf-name"
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Evening Digest"
                  className="text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="wf-schedule" className="text-xs">
                  Schedule
                </Label>
                <select
                  id="wf-schedule"
                  value={formInterval}
                  onChange={(e) => setFormInterval(Number(e.target.value))}
                  className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {SCHEDULE_PRESETS.map((p) => (
                    <option key={p.intervalMinutes} value={p.intervalMinutes}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wf-summary" className="text-xs">
                Description
              </Label>
              <Input
                id="wf-summary"
                type="text"
                value={formSummary}
                onChange={(e) => setFormSummary(e.target.value)}
                placeholder="Short summary"
                className="text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wf-prompt" className="text-xs">
                Instructions
              </Label>
              <Textarea
                id="wf-prompt"
                required
                rows={4}
                value={formPrompt}
                onChange={(e) => setFormPrompt(e.target.value)}
                placeholder="What should the assistant do?"
                className="text-xs"
              />
            </div>

            {formInterval > 0 && (
              <div className="flex items-center justify-between pt-1">
                <Label htmlFor="wf-enabled" className="text-xs">
                  Turn schedule on
                </Label>
                <Switch
                  id="wf-enabled"
                  checked={formEnabled}
                  onCheckedChange={setFormEnabled}
                />
              </div>
            )}

            <DialogFooter className="pt-2 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Workflows Grid */}
      <section>
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <Card key={i} className="h-36 animate-pulse bg-muted/40" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {workflows.map((wf) => (
              <Card key={wf.id} className="p-4 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <h3 className="text-sm font-semibold text-foreground">
                      {wf.name}
                    </h3>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => openCloneEditor(wf)}
                        aria-label={`Clone ${wf.name}`}
                        title="Clone as custom workflow"
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </Button>
                      {wf.isCustom && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => openEditEditor(wf)}
                            aria-label="Edit workflow"
                            title="Edit workflow"
                            className="h-7 w-7 text-muted-foreground hover:text-foreground"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                          {confirmDeleteId === wf.id ? (
                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => void handleDeleteWorkflow(wf.id)}
                              className="h-7 px-2 text-[11px]"
                            >
                              Delete
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setConfirmDeleteId(wf.id)}
                              aria-label="Delete workflow"
                              title="Delete workflow"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3">
                    {wf.summary}
                  </p>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  disabled={turnActive}
                  onClick={() => void onRunWorkflow(wf.id, wf.defaultPrompt)}
                  className="w-full"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run
                </Button>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Schedules */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Scheduled</h2>
          <span className="text-xs text-muted-foreground">
            {jobs.filter((j) => j.enabled).length} of {jobs.length} on
          </span>
        </div>

        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Cadence</th>
                <th className="py-3 px-4 font-medium">Last run</th>
                <th className="py-3 px-4 font-medium text-right">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {jobs.map((job) => (
                <tr key={job.id} className="hover:bg-muted/30 transition-colors">
                  <td className="py-3 px-4 font-medium text-foreground">
                    {job.name}
                  </td>
                  <td className="py-3 px-4 text-muted-foreground whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      {job.cronLabel}
                    </span>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                    {job.lastRunAt ? new Date(job.lastRunAt).toLocaleString() : "—"}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-3">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={turnActive}
                        onClick={() => void handleRunJobNow(job)}
                        className="h-7 px-2.5 text-xs"
                      >
                        Run now
                      </Button>
                      <Switch
                        checked={job.enabled}
                        onCheckedChange={(checked) => void handleToggleJob(job, checked)}
                        aria-label={`Toggle ${job.name}`}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>

      {/* Run History */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">
            History
            <span className="ml-2 text-xs font-normal font-mono tabular-nums text-muted-foreground">
              {filteredRuns.length}
              {filteredRuns.length !== runs.length ? ` / ${runs.length}` : ""}
            </span>
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="text"
                value={runQuery}
                onChange={(e) => setRunQuery(e.target.value)}
                placeholder="Filter runs…"
                aria-label="Filter run history"
                className="w-44 h-8 pl-8 text-xs"
              />
            </div>
            <select
              aria-label="Filter runs by status"
              value={runStatusFilter}
              onChange={(e) => setRunStatusFilter(e.target.value as RunStatusFilter)}
              className="h-8 px-2.5 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="all">All statuses</option>
              <option value="completed">Completed</option>
              <option value="running">Running</option>
              <option value="failed">Failed / Stopped</option>
            </select>
          </div>
        </div>

        <Card className="overflow-hidden">
          {filteredRuns.length === 0 ? (
            <div className="p-5 text-xs text-muted-foreground">
              {runs.length === 0 ? "No runs yet." : "No runs match your filter."}
            </div>
          ) : (
            <div className="divide-y divide-border">
              {filteredRuns.map((run) => {
                const isExpanded = expandedRunId === run.id;
                const isCopied = copiedRunId === run.id;
                const isSavingReport = savingRunId === run.id;
                return (
                  <Collapsible
                    key={run.id}
                    open={isExpanded}
                    onOpenChange={(open) => setExpandedRunId(open ? run.id : null)}
                    className="text-xs"
                  >
                    <CollapsibleTrigger className="w-full px-4 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 text-left hover:bg-muted/30 transition-colors cursor-pointer">
                      <span className="flex items-center gap-2 min-w-0">
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        )}
                        <span className="font-medium text-foreground truncate">
                          {run.workflowName}
                        </span>
                      </span>

                      <span className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                        <span
                          className={`font-medium ${
                            run.status === "completed"
                              ? "text-emerald-700 dark:text-emerald-400"
                              : run.status === "failed" || run.status === "aborted"
                                ? "text-destructive"
                                : "text-amber-700 dark:text-amber-400"
                          }`}
                        >
                          {run.status}
                        </span>
                        <span className="text-muted-foreground">
                          {new Date(run.startedAt).toLocaleString()}
                        </span>
                      </span>
                    </CollapsibleTrigger>

                    <CollapsibleContent>
                      <div className="px-6 pb-4 pt-3 border-t border-border bg-muted/30 space-y-3">
                        {run.summary && (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleCopyRun(run)}
                              className="h-7 px-2.5 text-[11px]"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy
                                </>
                              )}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={isSavingReport}
                              onClick={() => void handleSaveRunToFile(run)}
                              className="h-7 px-2.5 text-[11px]"
                            >
                              <FileDown className="w-3 h-3" />
                              {isSavingReport ? "Saving…" : "Save to Files"}
                            </Button>
                          </div>
                        )}

                        <div className="space-y-2 text-xs text-foreground leading-relaxed [&_h1]:text-sm [&_h1]:font-bold [&_h2]:text-xs [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_code]:font-mono [&_code]:bg-muted [&_code]:px-1 [&_code]:rounded">
                          <Markdown
                            remarkPlugins={[remarkGfm]}
                            components={{
                              a: ({ href, children }) => {
                                const safe = safeMarkdownUrl(href);
                                if (!safe) return <span>{children}</span>;
                                return (
                                  <a
                                    href={safe}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="underline text-blue-600 dark:text-blue-400"
                                  >
                                    {children}
                                  </a>
                                );
                              }
                            }}
                          >
                            {run.summary || "_No output captured._"}
                          </Markdown>
                        </div>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                );
              })}
            </div>
          )}
        </Card>
      </section>
    </div>
  );
}
