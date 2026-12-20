import { Router } from "express";
import type { AppContext } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";
import { CORE_WORKFLOWS } from "../orchestrator/workflows.ts";
import type { WorkflowItem } from "../../shared/types.ts";

export function createWorkflowsRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { db, resolveWorkflowById, startTurn } = ctx;

  router.get("/api/workflows", requireAuth, (_req, res) => {
    const builtIn: WorkflowItem[] = CORE_WORKFLOWS.map((w) => ({ ...w, isCustom: false }));
    const custom = db.listCustomWorkflows();
    res.json({
      workflows: [...custom, ...builtIn],
      jobs: db.listScheduledJobs(),
      runs: db.listWorkflowRuns(40)
    });
  });

  router.post("/api/workflows", requireAuth, (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const summary = typeof req.body?.summary === "string" ? req.body.summary.trim() : "";
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const expectedLayers =
      typeof req.body?.expectedLayers === "string" && req.body.expectedLayers.trim()
        ? req.body.expectedLayers.trim()
        : "Custom Automation · PolicyEngine Guarded";
    const intervalRaw = req.body?.intervalMinutes;
    const intervalMinutes =
      typeof intervalRaw === "number" && Number.isFinite(intervalRaw) && intervalRaw >= 5
        ? Math.min(Math.round(intervalRaw), 10080)
        : null;
    const scheduleLabel =
      typeof req.body?.scheduleLabel === "string" && req.body.scheduleLabel.trim()
        ? req.body.scheduleLabel.trim()
        : intervalMinutes
          ? `Every ${intervalMinutes} min`
          : "Manual only";
    const enabled = req.body?.enabled !== false;

    if (!name || !prompt) {
      res.status(400).json({ error: "Workflow name and prompt are required." });
      return;
    }

    const workflow = db.createCustomWorkflow({
      name,
      summary: summary || prompt.slice(0, 140),
      prompt,
      expectedLayers,
      scheduleLabel,
      intervalMinutes,
      enabled
    });
    db.appendAudit({
      event: "custom_workflow_created",
      tainted: false,
      outcome: "ok",
      detail: `${workflow.name} (${scheduleLabel})`
    });
    res.status(201).json({ workflow, jobs: db.listScheduledJobs() });
  });

  router.put("/api/workflows/:id", requireAuth, (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const summary = typeof req.body?.summary === "string" ? req.body.summary.trim() : "";
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const expectedLayers =
      typeof req.body?.expectedLayers === "string" && req.body.expectedLayers.trim()
        ? req.body.expectedLayers.trim()
        : undefined;
    const intervalRaw = req.body?.intervalMinutes;
    const intervalMinutes =
      typeof intervalRaw === "number" && Number.isFinite(intervalRaw) && intervalRaw >= 5
        ? Math.min(Math.round(intervalRaw), 10080)
        : null;
    const scheduleLabel =
      typeof req.body?.scheduleLabel === "string" && req.body.scheduleLabel.trim()
        ? req.body.scheduleLabel.trim()
        : intervalMinutes
          ? `Every ${intervalMinutes} min`
          : "Manual only";
    const enabled = req.body?.enabled !== false;

    if (!name || !prompt) {
      res.status(400).json({ error: "Workflow name and prompt are required." });
      return;
    }

    const updated = db.updateCustomWorkflow(req.params.id, {
      name,
      summary: summary || prompt.slice(0, 140),
      prompt,
      expectedLayers,
      scheduleLabel,
      intervalMinutes,
      enabled
    });
    if (!updated) {
      res.status(404).json({ error: "Custom workflow not found." });
      return;
    }
    res.json({ workflow: updated, jobs: db.listScheduledJobs() });
  });

  router.delete("/api/workflows/:id", requireAuth, (req, res) => {
    const deleted = db.deleteCustomWorkflow(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: "Custom workflow not found." });
      return;
    }
    db.appendAudit({
      event: "custom_workflow_deleted",
      tainted: false,
      outcome: "ok",
      detail: req.params.id
    });
    res.json({ ok: true, jobs: db.listScheduledJobs() });
  });

  router.patch("/api/scheduler/:id", requireAuth, (req, res) => {
    db.toggleScheduledJob(req.params.id, Boolean(req.body?.enabled));
    res.json({ ok: true, jobs: db.listScheduledJobs() });
  });

  router.post("/api/scheduler/:id/run", requireAuth, (req, res) => {
    const job = db.listScheduledJobs().find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: "Scheduled job not found." });
      return;
    }
    const wf = resolveWorkflowById(job.workflowId);
    if (!wf) {
      res.status(404).json({ error: "Workflow definition not found." });
      return;
    }
    const googleAccessToken =
      typeof req.headers["x-google-access-token"] === "string"
        ? req.headers["x-google-access-token"].trim()
        : undefined;
    const started = startTurn({
      prompt: wf.defaultPrompt,
      workflowId: wf.id,
      jobId: job.id,
      trigger: "scheduled",
      googleAccessToken
    });
    if ("error" in started) {
      res.status(started.status).json({ error: started.error });
      return;
    }
    res.status(202).json({ ok: true, turnId: started.turnId, runId: started.runId });
  });

  router.post("/api/workflows/:id/run", requireAuth, (req, res) => {
    const wf = resolveWorkflowById(req.params.id);
    if (!wf) {
      res.status(404).json({ error: "Workflow not found." });
      return;
    }
    const googleAccessToken =
      typeof req.headers["x-google-access-token"] === "string"
        ? req.headers["x-google-access-token"].trim()
        : undefined;
    const started = startTurn({
      prompt: wf.defaultPrompt,
      workflowId: wf.id,
      trigger: "manual",
      googleAccessToken
    });
    if ("error" in started) {
      res.status(started.status).json({ error: started.error });
      return;
    }
    res
      .status(202)
      .json({ ok: true, turnId: started.turnId, sessionId: started.sessionId, workflow: wf });
  });

  return router;
}
