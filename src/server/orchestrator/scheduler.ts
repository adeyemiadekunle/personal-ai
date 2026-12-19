import type { ScheduledJob, ServerEvent, WorkflowItem } from "../../shared/types.ts";
import type { AgentDatabase } from "../db/sqlite.ts";
import { CORE_WORKFLOWS } from "./workflows.ts";

const JOB_INTERVALS_MS: Record<string, number> = {
  "job-morning-briefing": 24 * 60 * 60 * 1000,
  "job-pr-readiness": 4 * 60 * 60 * 1000,
  "job-draft-triage": 4 * 60 * 60 * 1000
};

/**
 * Live background interval scheduler for built-in and custom workflows.
 * Polls SQLite `scheduled_jobs` every 30s and dispatches due enabled jobs when no turn is running.
 */
export class WorkflowScheduler {
  private readonly db: AgentDatabase;
  private readonly isTurnBusy: () => boolean;
  private readonly triggerJob: (job: ScheduledJob, prompt: string) => void;
  private readonly emit: (event: ServerEvent) => void;
  private timer: NodeJS.Timeout | null = null;

  constructor(params: {
    db: AgentDatabase;
    isTurnBusy: () => boolean;
    triggerJob: (job: ScheduledJob, prompt: string) => void;
    emit: (event: ServerEvent) => void;
  }) {
    this.db = params.db;
    this.isTurnBusy = params.isTurnBusy;
    this.triggerJob = params.triggerJob;
    this.emit = params.emit;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick();
    }, 30_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  resolveWorkflow(workflowId: string): WorkflowItem | null {
    const core = CORE_WORKFLOWS.find((w) => w.id === workflowId);
    if (core) {
      return { ...core, isCustom: false };
    }
    return this.db.getCustomWorkflow(workflowId);
  }

  computeNextRunAt(jobId: string, fromMs = Date.now(), workflowId?: string): number {
    if (workflowId) {
      const custom = this.db.getCustomWorkflow(workflowId);
      if (custom?.intervalMinutes && custom.intervalMinutes >= 5) {
        return fromMs + custom.intervalMinutes * 60 * 1000;
      }
    }
    const interval = JOB_INTERVALS_MS[jobId] ?? 6 * 60 * 60 * 1000;
    return fromMs + interval;
  }

  private tick(): void {
    if (this.isTurnBusy()) return;
    const now = Date.now();
    const jobs = this.db.listScheduledJobs();
    for (const job of jobs) {
      if (!job.enabled) continue;
      if (job.nextRunAt !== null && job.nextRunAt <= now) {
        const wf = this.resolveWorkflow(job.workflowId);
        if (!wf) continue;
        const nextRunAt = this.computeNextRunAt(job.id, now, job.workflowId);
        this.db.markScheduledJobRun(job.id, "running", nextRunAt);
        this.emit({
          type: "workflow_run_updated",
          timestamp: now,
          payload: { jobId: job.id, workflowId: job.workflowId, status: "running" }
        });
        this.triggerJob(job, wf.defaultPrompt);
        break;
      }
    }
  }
}
