import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import { createServer as createViteServer } from "vite";
import { createFxAgentAdapter } from "./src/server/agent/fxAdapter.ts";
import { loadConfig } from "./src/server/config/env.ts";
import type { AppContext, StartTurnOptions, StartTurnResult } from "./src/server/context.ts";
import { AgentDatabase } from "./src/server/db/sqlite.ts";
import { LiveMcpManager } from "./src/server/mcp/liveMcp.ts";
import { buildAgentTools } from "./src/server/mcp/registry.ts";
import { WebPushDispatcher } from "./src/server/notifications/webPush.ts";
import { MemoryManager } from "./src/server/orchestrator/memory.ts";
import { WorkflowScheduler } from "./src/server/orchestrator/scheduler.ts";
import { CORE_WORKFLOWS } from "./src/server/orchestrator/workflows.ts";
import { createApprovalsRouter } from "./src/server/routes/approvals.ts";
import { createAuthRouter } from "./src/server/routes/auth.ts";
import { createChatRouter } from "./src/server/routes/chat.ts";
import { createMemoryRouter } from "./src/server/routes/memory.ts";
import { createPolicyRouter } from "./src/server/routes/policy.ts";
import { createPushRouter } from "./src/server/routes/push.ts";
import { createStarterRouter } from "./src/server/routes/starter.ts";
import { createTodayRouter } from "./src/server/routes/today.ts";
import { createWorkflowsRouter } from "./src/server/routes/workflows.ts";
import { createWorkspaceRouter } from "./src/server/routes/workspace.ts";
import { ApprovalQueue } from "./src/server/security/approvalQueue.ts";
import { PolicyEngine } from "./src/server/security/policyEngine.ts";
import { TotpFallback } from "./src/server/security/totpFallback.ts";
import { WebAuthnManager } from "./src/server/security/webauthn.ts";
import { SseHub } from "./src/server/sse.ts";
import { wrapToolWithGuard, type AgentTool } from "./src/server/tools/guardWrapper.ts";
import type { WorkflowItem } from "./src/shared/types.ts";

async function startServer() {
  const config = loadConfig();
  const rootDir = process.cwd();
  const migrationsPath = path.join(rootDir, "src", "server", "db", "migrations.sql");
  const policyPath = path.join(rootDir, "config", "risk-policy.json");
  const mcpConfigPath = path.join(rootDir, "config", "mcp-servers.example.json");

  const db = new AgentDatabase(config.dataDir, migrationsPath);
  const policy = new PolicyEngine(policyPath, config.allowedGithubRepos, config.workspaceDir);
  policy.loadTierOverrides(db.listToolTierOverrides());
  const savedRepos = db.getAppSetting<string[]>("allowed_github_repos");
  if (Array.isArray(savedRepos)) {
    policy.setAllowedGithubRepos(savedRepos);
  }

  const sse = new SseHub();
  const memory = new MemoryManager(db);
  const webPush = new WebPushDispatcher(
    db,
    config.vapidPublicKey,
    config.vapidPrivateKey,
    (event) => sse.broadcast(event)
  );
  const webauthn = new WebAuthnManager(config.rpID, config.rpName, config.origin, db);
  const totp = new TotpFallback(
    db,
    config.secretKeyHex,
    config.totpMaxAttempts,
    config.totpWindowMs
  );

  const queue = new ApprovalQueue(
    config.approvalTtlMs,
    db,
    (record) => {
      sse.broadcast({
        type: "approval_required",
        timestamp: Date.now(),
        payload: { approval: record }
      });
      webPush.notify({
        title: `Tier ${record.effectiveTier} Approval Required`,
        body: `${record.tool}${record.escalatedByTaint ? " (Escalated by Turn Taint)" : ""}`,
        tag: `approval-${record.actionId}`,
        url: `/?approval=${encodeURIComponent(record.actionId)}`,
        requireInteraction: true
      });
    },
    (record) => {
      sse.broadcast({
        type: "approval_resolved",
        timestamp: Date.now(),
        payload: { approval: record }
      });
    }
  );

  const guardDeps = {
    policy,
    queue,
    db,
    onTaintChanged: (
      turnState: Parameters<Parameters<typeof wrapToolWithGuard>[1]["onTaintChanged"]>[0],
      sourceTool: string
    ) => {
      sse.broadcast({
        type: "taint_changed",
        timestamp: Date.now(),
        payload: {
          turnId: turnState.turnId,
          tainted: turnState.tainted,
          taintSources: turnState.taintSources,
          sourceTool
        }
      });
    },
    emitSensitivePause: (toolName: string, matchedPattern: string, turnId: string) => {
      sse.broadcast({
        type: "sensitive_pause",
        timestamp: Date.now(),
        payload: { turnId, tool: toolName, matchedPattern }
      });
    }
  };

  const baseRawTools = buildAgentTools({
    workspaceDir: config.workspaceDir,
    openshell: config.openshell,
    githubToken: config.githubToken,
    defaultGithubRepo: config.allowedGithubRepos[0] || "owner/personal-ai-bot"
  });

  let guardedTools: AgentTool[] = baseRawTools.map((tool) => wrapToolWithGuard(tool, guardDeps));

  const harness = createFxAgentAdapter({
    apiKey: config.geminiApiKey,
    fxConfig: config.fx,
    tools: guardedTools,
    memory,
    emit: (event) => sse.broadcast(event)
  });

  const liveMcp = new LiveMcpManager(db, () => {
    guardedTools = [...baseRawTools, ...liveMcp.getAdaptedTools()].map((tool) =>
      wrapToolWithGuard(tool, guardDeps)
    );
    void harness.refreshTools(guardedTools);
  });
  void liveMcp.connectAllSaved();

  let activeTurnController: AbortController | null = null;

  const abortActiveTurn = () => {
    activeTurnController?.abort();
    activeTurnController = null;
    queue.cancelAll();
    sse.broadcast({
      type: "aborted",
      timestamp: Date.now(),
      payload: { reason: "Global kill switch activated by owner." }
    });
  };

  const resolveWorkflowById = (workflowId: string): WorkflowItem | null => {
    const core = CORE_WORKFLOWS.find((w) => w.id === workflowId);
    if (core) return { ...core, isCustom: false };
    return db.getCustomWorkflow(workflowId);
  };

  const startTurn = (opts: StartTurnOptions): StartTurnResult => {
    if (activeTurnController) {
      return {
        status: 409,
        error:
          "A turn is currently running. Steer the running turn, wait for completion, or press Stop All."
      };
    }

    const turnId = crypto.randomUUID();
    const controller = new AbortController();
    activeTurnController = controller;

    const resolvedWorkflow = opts.workflowId ? resolveWorkflowById(opts.workflowId) : null;

    let session = opts.sessionId ? db.getChatSession(opts.sessionId) : null;
    if (!session) {
      const titleSeed = resolvedWorkflow ? resolvedWorkflow.name : opts.prompt.slice(0, 48);
      session = db.createChatSession({
        title: titleSeed || "New Conversation",
        model: opts.model || config.fx.model,
        effort: opts.effort || "default"
      });
    } else if (opts.model || opts.effort) {
      db.updateChatSession(session.id, {
        model: opts.model || session.model,
        effort: opts.effort || session.effort
      });
    }

    const attachmentNotes: string[] = [];
    if (opts.images && opts.images.length > 0) {
      attachmentNotes.push(
        `[Attached ${opts.images.length} image(s): ${opts.images.map((i) => i.name).join(", ")}]`
      );
    }
    if (opts.documents && opts.documents.length > 0) {
      attachmentNotes.push(
        `[Attached ${opts.documents.length} document(s): ${opts.documents.map((d) => d.name).join(", ")}]`
      );
    }

    const activeSession = session;
    db.appendChatMessage({
      id: `user-${turnId}`,
      sessionId: activeSession.id,
      kind: "user",
      text:
        attachmentNotes.length > 0
          ? `${opts.prompt}\n\n${attachmentNotes.join("\n")}`
          : opts.prompt,
      timestamp: Date.now()
    });

    let runId: string | undefined;
    if (opts.workflowId) {
      runId = crypto.randomUUID();
      db.insertWorkflowRun({
        id: runId,
        jobId: opts.jobId ?? null,
        workflowId: opts.workflowId,
        workflowName: resolvedWorkflow?.name ?? opts.workflowId,
        trigger: opts.trigger ?? "manual",
        status: "running",
        summary: "Running via libfx harness...",
        startedAt: Date.now(),
        finishedAt: null
      });
      sse.broadcast({
        type: "workflow_run_updated",
        timestamp: Date.now(),
        payload: { runId, workflowId: opts.workflowId, status: "running" }
      });
    }

    void harness
      .runTurn({
        turnId,
        sessionId: activeSession.id,
        fxSessionId: activeSession.fxSessionId,
        prompt: opts.prompt,
        images: opts.images,
        documents: opts.documents,
        model: opts.model || activeSession.model,
        effort: opts.effort || activeSession.effort,
        workflowId: opts.workflowId,
        googleAccessToken: opts.googleAccessToken,
        signal: controller.signal
      })
      .then(({ summary, turnState, fxSessionId, usage }) => {
        db.updateChatSession(activeSession.id, { fxSessionId });
        db.appendChatMessage({
          id: `asst-${turnId}`,
          sessionId: activeSession.id,
          kind: "assistant",
          title: "Personal AI Bot",
          text: summary,
          usage,
          timestamp: Date.now()
        });

        if (opts.workflowId) {
          if (runId) {
            db.finishWorkflowRun(runId, "completed", summary);
          }
          const matchingJob = opts.jobId
            ? db.listScheduledJobs().find((j) => j.id === opts.jobId)
            : db.listScheduledJobs().find((j) => j.workflowId === opts.workflowId);
          if (matchingJob) {
            db.markScheduledJobRun(
              matchingJob.id,
              "completed",
              scheduler.computeNextRunAt(matchingJob.id, Date.now(), matchingJob.workflowId)
            );
          }
          sse.broadcast({
            type: "workflow_run_updated",
            timestamp: Date.now(),
            payload: { runId, workflowId: opts.workflowId, status: "completed" }
          });
          webPush.notify({
            title: `${resolvedWorkflow?.name ?? opts.workflowId} Ready`,
            body: summary.slice(0, 140),
            tag: `workflow-${opts.workflowId}`,
            url: "/"
          });
        }
        return turnState;
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        const aborted = controller.signal.aborted;
        db.appendChatMessage({
          id: `err-${turnId}`,
          sessionId: activeSession.id,
          kind: "error",
          title: aborted ? "Turn Aborted" : "Runtime Error",
          text: message,
          timestamp: Date.now()
        });
        if (opts.workflowId) {
          if (runId) {
            db.finishWorkflowRun(runId, aborted ? "aborted" : "failed", message);
          }
          const matchingJob = opts.jobId
            ? db.listScheduledJobs().find((j) => j.id === opts.jobId)
            : db.listScheduledJobs().find((j) => j.workflowId === opts.workflowId);
          if (matchingJob) {
            db.markScheduledJobRun(matchingJob.id, aborted ? "aborted" : "failed");
          }
          sse.broadcast({
            type: "workflow_run_updated",
            timestamp: Date.now(),
            payload: { runId, workflowId: opts.workflowId, status: aborted ? "aborted" : "failed" }
          });
        }
        sse.broadcast({
          type: "error",
          timestamp: Date.now(),
          payload: { turnId, sessionId: activeSession.id, message }
        });
      })
      .finally(() => {
        if (activeTurnController === controller) {
          activeTurnController = null;
        }
      });

    return { turnId, sessionId: activeSession.id, runId };
  };

  const scheduler = new WorkflowScheduler({
    db,
    isTurnBusy: () => Boolean(activeTurnController),
    triggerJob: (job, prompt) => {
      startTurn({
        prompt,
        workflowId: job.workflowId,
        jobId: job.id,
        trigger: "scheduled"
      });
    },
    emit: (ev) => sse.broadcast(ev)
  });
  scheduler.start();

  // Durable SIGTERM/SIGINT checkpoint handoff (scheduler + live MCP + libfx + SQLite WorkingTurnState)
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    scheduler.stop();
    void Promise.allSettled([harness.handOffOnSigterm(), liveMcp.closeAll()]).finally(() => {
      process.exit(0);
    });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  const ctx: AppContext = {
    config,
    rootDir,
    mcpConfigPath,
    db,
    policy,
    sse,
    memory,
    webPush,
    webauthn,
    totp,
    queue,
    harness,
    liveMcp,
    getGuardedTools: () => guardedTools,
    resolveWorkflowById,
    startTurn,
    abortActiveTurn
  };

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    next();
  });
  app.use(express.json({ limit: "12mb" }));

  // Mount domain API routers
  app.use(createAuthRouter(ctx));
  app.use(createChatRouter(ctx));
  app.use(createWorkspaceRouter(ctx));
  app.use(createApprovalsRouter(ctx));
  app.use(createTodayRouter(ctx));
  app.use(createMemoryRouter(ctx));
  app.use(createWorkflowsRouter(ctx));
  app.use(createPolicyRouter(ctx));
  app.use(createPushRouter(ctx));
  app.use(createStarterRouter(ctx));

  // Unknown API routes always return JSON 404 (never fall through to SPA index.html)
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  // ---- Vite Middleware (Dev) or Built Static Assets (Prod) ----
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(rootDir, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  if (config.usingEphemeralSecretKey && db.getTotp()?.enabled) {
    console.error(
      "[security] Existing enabled TOTP secret detected while using an ephemeral SECRET_KEY_HEX. " +
        "Set the original SECRET_KEY_HEX or re-enroll TOTP in Security & Policy."
    );
  }

  app.listen(config.port, config.host, () => {
    console.log(`Personal AI Bot v2 host daemon listening on http://${config.host}:${config.port}`);
    console.log(`SQLite WAL (${db.walMode}) initialized at ${db.dbPath} | FTS5=${db.fts5Ready}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start Personal AI Bot v2 server:", err);
  process.exit(1);
});
