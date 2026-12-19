import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import { createFxAgentAdapter } from "./src/server/agent/fxAdapter.ts";
import { synthesizeSpeechWav, transcribeVoiceAudio } from "./src/server/agent/geminiMedia.ts";
import { loadConfig } from "./src/server/config/env.ts";
import { AgentDatabase } from "./src/server/db/sqlite.ts";
import { buildAgentTools, loadMcpConfigs } from "./src/server/mcp/registry.ts";
import { LiveMcpManager } from "./src/server/mcp/liveMcp.ts";
import { WebPushDispatcher } from "./src/server/notifications/webPush.ts";
import { MemoryManager } from "./src/server/orchestrator/memory.ts";
import { WorkflowScheduler } from "./src/server/orchestrator/scheduler.ts";
import { CORE_WORKFLOWS } from "./src/server/orchestrator/workflows.ts";
import { ApprovalQueue } from "./src/server/security/approvalQueue.ts";
import { PolicyEngine } from "./src/server/security/policyEngine.ts";
import { TotpFallback } from "./src/server/security/totpFallback.ts";
import { WebAuthnManager } from "./src/server/security/webauthn.ts";
import { SseHub } from "./src/server/sse.ts";
import {
  buildStarterZipBuffer,
  listStarterFiles,
  readStarterFileContent
} from "./src/server/starterExport.ts";
import { wrapToolWithGuard, type AgentTool } from "./src/server/tools/guardWrapper.ts";
import { getOpenShellRuntimeInfo } from "./src/server/tools/shellSandbox.ts";
import {
  deleteWorkspaceFile,
  listWorkspaceTree,
  readWorkspaceFile,
  searchWorkspaceFiles,
  writeWorkspaceFile
} from "./src/server/tools/workspaceFiles.ts";
import type {
  PromptDocumentAttachment,
  PromptImageAttachment,
  WorkflowItem
} from "./src/shared/types.ts";

interface AuthedRequest extends Request {
  sessionDeviceLabel?: string;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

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
    onTaintChanged: (turnState: Parameters<Parameters<typeof wrapToolWithGuard>[1]["onTaintChanged"]>[0], sourceTool: string) => {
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

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "12mb" }));

  const extractBearer = (req: Request): string | undefined => {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith("Bearer ")) {
      return auth.slice(7).trim();
    }
    return undefined;
  };

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    const session = db.validateSession(token);
    if (!session) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    req.sessionDeviceLabel = session.deviceLabel;
    next();
  };

  // ---- Public Auth & Health Status ----
  app.get("/api/auth/status", (req, res) => {
    const token = extractBearer(req);
    const session = db.validateSession(token);
    const hasEnvPasscode = Boolean(config.ownerPasscodeEnv);
    const claimed = hasEnvPasscode || db.hasOwnerCredential() || db.listPasskeys().length > 0;

    res.json({
      claimed,
      hasEnvPasscode,
      authenticated: Boolean(session),
      deviceLabel: session?.deviceLabel,
      passkeysCount: db.listPasskeys().length,
      totpEnabled: totp.isEnabled(),
      webauthnRpId: config.rpID,
      webauthnOrigin: config.origin,
      sqliteWalMode: db.walMode,
      fts5Ready: db.fts5Ready,
      vapidConfigured: webPush.isVapidConfigured(),
      geminiConfigured: Boolean(config.geminiApiKey),
      githubTokenConfigured: Boolean(config.githubToken)
    });
  });

  // First-run device claim (atomic one-time bootstrap locked once claimed or when env passcode is configured)
  app.post("/api/auth/claim", (req, res) => {
    if (config.ownerPasscodeEnv) {
      res.status(409).json({ error: "Host passcode is configured via OWNER_PASSCODE environment variable." });
      return;
    }
    if (db.hasOwnerCredential()) {
      res.status(409).json({ error: "Host owner credential has already been claimed. Sign in instead." });
      return;
    }
    const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
    const deviceLabel =
      typeof req.body?.deviceLabel === "string" && req.body.deviceLabel.trim()
        ? req.body.deviceLabel.trim().slice(0, 64)
        : "Primary Device";

    if (passcode.length < 6) {
      res.status(400).json({ error: "Choose an owner passcode of at least 6 characters." });
      return;
    }

    const ok = db.claimOwnerPasscode(passcode, deviceLabel);
    if (!ok) {
      res.status(409).json({ error: "Owner credential already claimed." });
      return;
    }

    const token = db.createSession(deviceLabel, config.sessionTtlMs);
    db.appendAudit({
      event: "owner_device_claimed",
      tainted: false,
      outcome: "ok",
      detail: `Claimed by ${deviceLabel}`
    });
    res.json({ ok: true, token, deviceLabel });
  });

  // Sign in with Owner Passcode (env OWNER_PASSCODE always overrides claimed DB hash)
  app.post("/api/auth/login/passcode", (req, res) => {
    const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
    const deviceLabel =
      typeof req.body?.deviceLabel === "string" && req.body.deviceLabel.trim()
        ? req.body.deviceLabel.trim().slice(0, 64)
        : "Browser Session";

    if (!passcode) {
      res.status(400).json({ error: "Passcode is required." });
      return;
    }

    const verified = config.ownerPasscodeEnv
      ? timingSafeStringEqual(passcode, config.ownerPasscodeEnv)
      : db.verifyOwnerPasscode(passcode);

    if (!verified) {
      db.appendAudit({
        event: "login_passcode_failed",
        tainted: false,
        outcome: "denied",
        detail: deviceLabel
      });
      res.status(403).json({ error: "Invalid owner passcode." });
      return;
    }

    const token = db.createSession(deviceLabel, config.sessionTtlMs);
    db.appendAudit({
      event: "login_passcode_ok",
      tainted: false,
      outcome: "ok",
      detail: deviceLabel
    });
    res.json({ ok: true, token, deviceLabel });
  });

  // Returning Passkey Login
  app.post("/api/auth/login/webauthn/options", async (req, res) => {
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const data = await webauthn.createLoginOptions(origin);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to build login options." });
    }
  });

  app.post("/api/auth/login/webauthn/verify", async (req, res) => {
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const { handle, response } = req.body ?? {};
      const passkey = await webauthn.verifyLogin(String(handle ?? ""), response, origin);
      const token = db.createSession(passkey.label, config.sessionTtlMs);
      db.appendAudit({
        event: "login_webauthn_ok",
        tainted: false,
        outcome: "ok",
        detail: passkey.label
      });
      res.json({ ok: true, token, deviceLabel: passkey.label });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : "Passkey login failed." });
    }
  });

  // SSE stream authenticated via short-lived single-use ticket
  app.get("/api/events", (req, res) => {
    const ticket = typeof req.query.ticket === "string" ? req.query.ticket : undefined;
    const valid = sse.consumeTicket(ticket);
    if (!valid) {
      res.status(401).json({ error: "Valid SSE stream ticket required." });
      return;
    }
    sse.addClient(res);
  });

  // ---- Authenticated API Routes ----
  app.post("/api/auth/logout", requireAuth, (req, res) => {
    const token = extractBearer(req);
    if (token) db.revokeSession(token);
    res.json({ ok: true });
  });

  app.post("/api/events/ticket", requireAuth, (req: AuthedRequest, res) => {
    const ticket = sse.issueTicket(req.sessionDeviceLabel ?? "Session");
    res.json({ ticket });
  });

  // Passkey Enrollment (Authenticated)
  app.get("/api/auth/passkeys", requireAuth, (_req, res) => {
    res.json({ passkeys: db.listPasskeys() });
  });

  app.post("/api/auth/passkeys/options", requireAuth, async (req, res) => {
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const label =
        typeof req.body?.label === "string" && req.body.label.trim()
          ? req.body.label.trim().slice(0, 64)
          : "Enrolled Passkey";
      const data = await webauthn.createRegistrationOptions(label, origin);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "WebAuthn options error." });
    }
  });

  app.post("/api/auth/passkeys/verify", requireAuth, async (req, res) => {
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const { handle, response } = req.body ?? {};
      const passkey = await webauthn.verifyRegistration(String(handle ?? ""), response, origin);
      db.appendAudit({
        event: "passkey_enrolled",
        tainted: false,
        outcome: "ok",
        detail: passkey.label
      });
      res.json({ ok: true, passkey });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Passkey verification failed." });
    }
  });

  app.delete("/api/auth/passkeys/:id", requireAuth, (req, res) => {
    const ok = db.deletePasskey(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Passkey not found." });
      return;
    }
    db.appendAudit({
      event: "passkey_revoked",
      tainted: false,
      outcome: "ok",
      detail: req.params.id
    });
    res.json({ ok: true, passkeys: db.listPasskeys() });
  });

  // TOTP Setup & Confirmation (AES-256-GCM encrypted at rest in SQLite)
  app.post("/api/auth/totp/setup", requireAuth, (_req, res) => {
    try {
      const setup = totp.beginSetup();
      res.json(setup);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "TOTP setup failed." });
    }
  });

  app.post("/api/auth/totp/confirm", requireAuth, (req, res) => {
    const code = typeof req.body?.code === "string" ? req.body.code : "";
    const ok = totp.confirmSetup(code);
    if (ok) {
      db.appendAudit({
        event: "totp_enabled",
        tainted: false,
        outcome: "ok",
        detail: "RFC 6238 TOTP fallback verified and active"
      });
      res.json({ ok: true });
    } else {
      res.status(400).json({ ok: false, error: "Invalid 6-digit TOTP code." });
    }
  });

  // ---- Multi-Session History, Chat, Steering, Workflows & Kill Switch ----
  const ALLOWED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
  const ALLOWED_DOC_MIMES = new Set([
    "application/pdf",
    "text/plain",
    "text/markdown",
    "text/csv",
    "text/html",
    "text/css",
    "text/javascript",
    "application/json",
    "application/xml",
    "application/x-yaml",
    "text/yaml"
  ]);

  const parseImages = (raw: unknown): PromptImageAttachment[] => {
    if (!Array.isArray(raw)) return [];
    const out: PromptImageAttachment[] = [];
    for (const item of raw.slice(0, 4)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const mimeType = typeof rec.mimeType === "string" ? rec.mimeType : "";
      const data = typeof rec.data === "string" ? rec.data.trim() : "";
      const name = typeof rec.name === "string" ? rec.name.slice(0, 80) : "image";
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) continue;
      if (!data || data.length > 5_000_000 || !/^[A-Za-z0-9+/=]+$/.test(data)) continue;
      out.push({
        name,
        mimeType: mimeType as PromptImageAttachment["mimeType"],
        data
      });
    }
    return out;
  };

  const parseDocuments = (raw: unknown): PromptDocumentAttachment[] => {
    if (!Array.isArray(raw)) return [];
    const out: PromptDocumentAttachment[] = [];
    for (const item of raw.slice(0, 4)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 120) : "document.txt";
      const mimeType = typeof rec.mimeType === "string" && rec.mimeType.trim() ? rec.mimeType.trim() : "text/plain";
      const encoding = rec.encoding === "base64" ? "base64" : "utf8";
      const content = typeof rec.content === "string" ? rec.content : "";
      if (!content) continue;
      if (mimeType === "application/pdf") {
        if (encoding !== "base64" || content.length > 6_000_000 || !/^[A-Za-z0-9+/=]+$/.test(content.trim())) {
          continue;
        }
      } else {
        if (!ALLOWED_DOC_MIMES.has(mimeType) && !mimeType.startsWith("text/")) {
          continue;
        }
        if (content.length > 400_000) continue;
      }
      out.push({
        name,
        mimeType,
        encoding,
        content,
        sizeBytes: typeof rec.sizeBytes === "number" ? rec.sizeBytes : content.length
      });
    }
    return out;
  };

  const resolveWorkflowById = (workflowId: string): WorkflowItem | null => {
    const core = CORE_WORKFLOWS.find((w) => w.id === workflowId);
    if (core) return { ...core, isCustom: false };
    return db.getCustomWorkflow(workflowId);
  };

  interface StartTurnOptions {
    prompt: string;
    sessionId?: string;
    workflowId?: string;
    jobId?: string | null;
    trigger?: "manual" | "scheduled";
    model?: string;
    effort?: string;
    images?: PromptImageAttachment[];
    documents?: PromptDocumentAttachment[];
    googleAccessToken?: string;
  }

  const startTurn = (
    opts: StartTurnOptions
  ): { turnId: string; sessionId: string; runId?: string } | { error: string; status: number } => {
    if (activeTurnController) {
      return {
        status: 409,
        error: "A turn is currently running. Steer the running turn, wait for completion, or press Stop All."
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
      attachmentNotes.push(`[Attached ${opts.images.length} image(s): ${opts.images.map((i) => i.name).join(", ")}]`);
    }
    if (opts.documents && opts.documents.length > 0) {
      attachmentNotes.push(`[Attached ${opts.documents.length} document(s): ${opts.documents.map((d) => d.name).join(", ")}]`);
    }

    const activeSession = session;
    db.appendChatMessage({
      id: `user-${turnId}`,
      sessionId: activeSession.id,
      kind: "user",
      text: attachmentNotes.length > 0 ? `${opts.prompt}\n\n${attachmentNotes.join("\n")}` : opts.prompt,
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

  // Durable SIGTERM checkpoint handoff (scheduler + live MCP + libfx + SQLite WorkingTurnState)
  process.on("SIGTERM", () => {
    scheduler.stop();
    void Promise.allSettled([harness.handOffOnSigterm(), liveMcp.closeAll()]).finally(() => {
      process.exit(0);
    });
  });

  app.get("/api/sessions", requireAuth, (_req, res) => {
    res.json({ sessions: db.listChatSessions(30) });
  });

  app.post("/api/sessions", requireAuth, (req, res) => {
    const title =
      typeof req.body?.title === "string" && req.body.title.trim()
        ? req.body.title.trim()
        : "New Session";
    const model = typeof req.body?.model === "string" ? req.body.model.trim() : config.fx.model;
    const effort = typeof req.body?.effort === "string" ? req.body.effort.trim() : "default";
    const session = db.createChatSession({ title, model, effort });
    res.status(201).json({ session });
  });

  app.get("/api/sessions/:id/messages", requireAuth, (req, res) => {
    const session = db.getChatSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found." });
      return;
    }
    res.json({ session, messages: db.listChatMessages(session.id) });
  });

  app.patch("/api/sessions/:id", requireAuth, (req, res) => {
    const existing = db.getChatSession(req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Session not found." });
      return;
    }
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title) {
      res.status(400).json({ error: "Title is required." });
      return;
    }
    db.updateChatSession(existing.id, { title: title.slice(0, 80) });
    res.json({ session: db.getChatSession(existing.id) });
  });

  app.delete("/api/sessions/:id", requireAuth, (req, res) => {
    db.deleteChatSession(req.params.id);
    res.json({ ok: true });
  });

  app.post("/api/chat", requireAuth, (req, res) => {
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : undefined;
    const workflowId = typeof req.body?.workflowId === "string" ? req.body.workflowId : undefined;
    const model = typeof req.body?.model === "string" ? req.body.model.trim() : undefined;
    const effort = typeof req.body?.effort === "string" ? req.body.effort.trim() : undefined;
    const images = parseImages(req.body?.images);
    const documents = parseDocuments(req.body?.documents);
    const googleAccessToken =
      typeof req.headers["x-google-access-token"] === "string"
        ? req.headers["x-google-access-token"].trim()
        : undefined;

    if (!prompt && images.length === 0 && documents.length === 0) {
      res.status(400).json({ error: "Prompt, image, or document attachment is required." });
      return;
    }

    const fallbackPrompt =
      documents.length > 0
        ? "Summarize and analyze the attached document(s)."
        : "Analyze the attached image(s).";

    const started = startTurn({
      prompt: prompt || fallbackPrompt,
      sessionId,
      workflowId,
      model,
      effort,
      images,
      documents,
      googleAccessToken,
      trigger: "manual"
    });
    if ("error" in started) {
      res.status(started.status).json({ error: started.error });
      return;
    }
    res.status(202).json({ ok: true, turnId: started.turnId, sessionId: started.sessionId });
  });

  // ---- Voice Transcription & TTS (Server-Side Gemini Interactions API) ----
  app.post("/api/voice/transcribe", requireAuth, async (req, res) => {
    const audioBase64 = typeof req.body?.audioBase64 === "string" ? req.body.audioBase64 : "";
    const mimeType = typeof req.body?.mimeType === "string" ? req.body.mimeType : "audio/webm";
    if (!audioBase64) {
      res.status(400).json({ error: "Recorded audio payload is required." });
      return;
    }
    try {
      const transcript = await transcribeVoiceAudio({ base64Audio: audioBase64, mimeType });
      res.json({ ok: true, transcript });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Voice transcription failed." });
    }
  });

  app.post("/api/voice/speak", requireAuth, async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) {
      res.status(400).json({ error: "Text is required for speech synthesis." });
      return;
    }
    try {
      const audio = await synthesizeSpeechWav(text);
      res.json({ ok: true, ...audio });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Speech synthesis failed." });
    }
  });

  // ---- Sandboxed Workspace File Viewer & Editor APIs ----
  app.get("/api/workspace/files", requireAuth, (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const entries = listWorkspaceTree(config.workspaceDir);
      const matches = q ? searchWorkspaceFiles(config.workspaceDir, q) : [];
      res.json({ workspaceDir: config.workspaceDir, entries, matches });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to list workspace files." });
    }
  });

  app.get("/api/workspace/file", requireAuth, (req, res) => {
    const relPath = typeof req.query.path === "string" ? req.query.path : "";
    try {
      const file = readWorkspaceFile(config.workspaceDir, relPath);
      res.json({ file });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to read workspace file." });
    }
  });

  app.put("/api/workspace/file", requireAuth, (req, res) => {
    const relPath = typeof req.body?.path === "string" ? req.body.path : "";
    const content = typeof req.body?.content === "string" ? req.body.content : "";
    try {
      const saved = writeWorkspaceFile(config.workspaceDir, relPath, content);
      db.appendAudit({
        event: saved.created ? "workspace_file_created_ui" : "workspace_file_updated_ui",
        tool: "workspace.write_file",
        tier: 1,
        tainted: false,
        outcome: "ok",
        detail: saved.path
      });
      res.json({ ok: true, file: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to save workspace file." });
    }
  });

  app.delete("/api/workspace/file", requireAuth, (req, res) => {
    const relPath = typeof req.query.path === "string" ? req.query.path : "";
    try {
      const removed = deleteWorkspaceFile(config.workspaceDir, relPath);
      db.appendAudit({
        event: "workspace_file_deleted_ui",
        tool: "workspace.delete_file",
        tier: 2,
        tainted: false,
        outcome: "ok",
        detail: removed.path
      });
      res.json({ ok: true, removed });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to delete workspace file." });
    }
  });

  app.post("/api/chat/steer", requireAuth, async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) {
      res.status(400).json({ error: "Steering guidance text is required." });
      return;
    }
    try {
      const steered = await harness.steerActiveTurn(text);
      res.json({ ok: true, messageId: steered.messageId });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Could not steer active turn." });
    }
  });

  app.post("/api/abort", requireAuth, (_req, res) => {
    abortActiveTurn();
    db.appendAudit({
      event: "global_kill_switch",
      tainted: Boolean(memory.getWorkingTurn()?.tainted),
      outcome: "aborted",
      detail: "Owner triggered global kill switch"
    });
    res.json({ ok: true });
  });

  app.post("/api/session/reset", requireAuth, (_req, res) => {
    harness.resetSession();
    res.json({ ok: true });
  });

  // ---- Approvals (Tier 1 Tap + Tier 2 Action-Bound WebAuthn / TOTP) ----
  app.get("/api/approvals", requireAuth, (_req, res) => {
    res.json({
      approvals: queue.listPending(),
      workingTurn: memory.getWorkingTurn()
    });
  });

  app.get("/api/approvals/history", requireAuth, (_req, res) => {
    res.json({ history: db.listApprovalAudit(50) });
  });

  app.post("/api/approvals/batch-approve", requireAuth, (req, res) => {
    const rawIds = Array.isArray(req.body?.actionIds) ? req.body.actionIds : [];
    const actionIds = rawIds
      .filter((id: unknown): id is string => typeof id === "string" && id.trim().length > 0)
      .slice(0, 50);

    const approvedIds: string[] = [];
    const skippedIds: string[] = [];

    for (const id of actionIds) {
      const pending = queue.get(id);
      if (!pending || pending.effectiveTier !== 1 || pending.tainted) {
        skippedIds.push(id);
        continue;
      }
      try {
        const updated = queue.decide(id, true);
        if (updated) {
          approvedIds.push(id);
        } else {
          skippedIds.push(id);
        }
      } catch {
        skippedIds.push(id);
      }
    }

    res.json({ ok: true, approvedIds, skippedIds });
  });

  app.post("/api/approvals/:id/decide", requireAuth, (req, res) => {
    try {
      const editedArgs =
        req.body?.editedArgs && typeof req.body.editedArgs === "object" && !Array.isArray(req.body.editedArgs)
          ? (req.body.editedArgs as Record<string, unknown>)
          : undefined;
      const updated = queue.decide(req.params.id, Boolean(req.body?.approved), editedArgs);
      if (!updated) {
        res.status(404).json({ error: "Pending approval not found or expired." });
        return;
      }
      res.json({ ok: true, approval: updated });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : "Decision failed." });
    }
  });

  // ---- Today Mission-Control Briefing Snapshot (Real Live Data Only) ----
  app.get("/api/today", requireAuth, async (req, res) => {
    const googleToken =
      typeof req.headers["x-google-access-token"] === "string"
        ? req.headers["x-google-access-token"].trim()
        : "";

    let calendarEvents: Array<{ id: string; summary: string; start: string; end: string; location?: string }> = [];
    let gmailMessages: Array<{ id: string; from: string; subject: string; date: string; snippet: string }> = [];
    let googleError: string | null = null;

    if (googleToken) {
      const nowIso = new Date().toISOString();
      const endIso = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
      const [calRes, mailRes] = await Promise.allSettled([
        fetch(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(nowIso)}&timeMax=${encodeURIComponent(endIso)}&singleEvents=true&orderBy=startTime&maxResults=6`,
          { headers: { Authorization: `Bearer ${googleToken}` } }
        ),
        fetch(
          "https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread&maxResults=5",
          { headers: { Authorization: `Bearer ${googleToken}` } }
        )
      ]);

      if (calRes.status === "fulfilled" && calRes.value.ok) {
        const calData = (await calRes.value.json()) as {
          items?: Array<{
            id?: string;
            summary?: string;
            location?: string;
            start?: { dateTime?: string; date?: string };
            end?: { dateTime?: string; date?: string };
          }>;
        };
        calendarEvents = (calData.items ?? []).map((ev) => ({
          id: ev.id ?? crypto.randomUUID(),
          summary: ev.summary ?? "(Untitled Event)",
          start: ev.start?.dateTime ?? ev.start?.date ?? "",
          end: ev.end?.dateTime ?? ev.end?.date ?? "",
          location: ev.location
        }));
      } else if (calRes.status === "fulfilled" && calRes.value.status === 401) {
        googleError = "Google Workspace session expired. Reconnect Google to refresh Gmail & Calendar.";
      }

      if (mailRes.status === "fulfilled" && mailRes.value.ok) {
        const listData = (await mailRes.value.json()) as { messages?: Array<{ id: string }> };
        const ids = (listData.messages ?? []).slice(0, 5);
        const headers = await Promise.allSettled(
          ids.map(async (m) => {
            const r = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
              { headers: { Authorization: `Bearer ${googleToken}` } }
            );
            if (!r.ok) return null;
            const d = (await r.json()) as {
              id: string;
              snippet?: string;
              payload?: { headers?: Array<{ name: string; value: string }> };
            };
            const hdrs = d.payload?.headers ?? [];
            const find = (k: string) => hdrs.find((h) => h.name.toLowerCase() === k)?.value ?? "";
            return {
              id: d.id,
              from: find("from"),
              subject: find("subject") || "(No Subject)",
              date: find("date"),
              snippet: d.snippet ?? ""
            };
          })
        );
        gmailMessages = headers
          .map((h) => (h.status === "fulfilled" ? h.value : null))
          .filter((v): v is NonNullable<typeof v> => Boolean(v));
      }
    }

    let githubItems: Array<{ number: number; title: string; isPr: boolean; state: string; updatedAt: string; url: string }> = [];
    const defaultRepo = config.allowedGithubRepos[0] || "";
    if (config.githubToken && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(defaultRepo)) {
      try {
        const ghRes = await fetch(
          `https://api.github.com/repos/${defaultRepo}/issues?state=open&per_page=6`,
          {
            headers: {
              Authorization: `Bearer ${config.githubToken}`,
              Accept: "application/vnd.github+json",
              "User-Agent": "personal-ai-bot-v2"
            }
          }
        );
        if (ghRes.ok) {
          const rows = (await ghRes.json()) as Array<{
            number: number;
            title: string;
            state: string;
            updated_at: string;
            html_url: string;
            pull_request?: unknown;
          }>;
          githubItems = rows.map((r) => ({
            number: r.number,
            title: r.title,
            isPr: Boolean(r.pull_request),
            state: r.state,
            updatedAt: r.updated_at,
            url: r.html_url
          }));
        }
      } catch {
        // leave empty on network failure
      }
    }

    const workspaceFiles = listWorkspaceTree(config.workspaceDir)
      .filter((e) => e.kind === "file")
      .slice(0, 8);

    res.json({
      googleConnected: Boolean(googleToken),
      googleError,
      calendarEvents,
      gmailMessages,
      githubConfigured: Boolean(config.githubToken),
      githubRepo: defaultRepo,
      githubItems,
      approvals: queue.listPending(),
      jobs: db.listScheduledJobs(),
      recentRuns: db.listWorkflowRuns(8),
      recentEpisodic: db.listEpisodicMemory(6),
      workspaceFiles,
      workingTurn: memory.getWorkingTurn()
    });
  });

  app.post("/api/approvals/:id/webauthn/options", requireAuth, async (req, res) => {
    try {
      const pending = queue.get(req.params.id);
      if (!pending || pending.effectiveTier !== 2) {
        res.status(404).json({ error: "Pending Tier 2 approval not found or expired." });
        return;
      }
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const options = await webauthn.createStepUpOptions(pending, origin);
      res.json({ options });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "WebAuthn step-up unavailable." });
    }
  });

  app.post("/api/approvals/:id/webauthn/verify", requireAuth, async (req, res) => {
    const actionId = req.params.id;
    const pending = queue.get(actionId);
    if (!pending || pending.effectiveTier !== 2) {
      res.status(404).json({ error: "Pending Tier 2 approval not found or expired." });
      return;
    }

    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    let verified = false;
    try {
      verified = await webauthn.verifyStepUp(pending, req.body?.response, origin);
    } finally {
      // Unconditional single-use burn (success or failure)
      if (verified) {
        queue.approveVerifiedTier2(actionId);
      } else {
        queue.burn(actionId);
      }
    }

    db.appendAudit({
      turnId: pending.turnId,
      actionId,
      event: "tier2_webauthn_stepup",
      tool: pending.tool,
      tier: 2,
      tainted: pending.tainted,
      outcome: verified ? "ok" : "denied"
    });
    res.status(verified ? 200 : 403).json({ ok: verified });
  });

  app.post("/api/approvals/:id/totp", requireAuth, (req, res) => {
    const actionId = req.params.id;
    const pending = queue.get(actionId);
    if (!pending || pending.effectiveTier !== 2) {
      res.status(404).json({ error: "Pending Tier 2 approval not found or expired." });
      return;
    }
    const code = typeof req.body?.code === "string" ? req.body.code : "";
    const result = totp.verify(code);

    if (result.ok) {
      queue.approveVerifiedTier2(actionId);
      db.appendAudit({
        turnId: pending.turnId,
        actionId,
        event: "tier2_totp_stepup",
        tool: pending.tool,
        tier: 2,
        tainted: pending.tainted,
        outcome: "ok"
      });
      res.json({ ok: true });
      return;
    }

    if (result.lockedOut) {
      queue.burn(actionId);
      res.status(429).json({
        ok: false,
        lockedOut: true,
        retryAfterSec: result.retryAfterSec,
        error: `TOTP rate-limited. Try again in ${result.retryAfterSec ?? 60}s.`
      });
      return;
    }

    res.status(403).json({
      ok: false,
      error: totp.isEnabled()
        ? "Invalid 6-digit TOTP code."
        : "TOTP fallback is not enabled yet. Set it up in Security & Policy."
    });
  });

  // ---- Memory (Working / Episodic / Semantic FTS5) ----
  app.get("/api/memory", requireAuth, (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const semantic = q ? db.searchSemanticFts(q, 20) : db.listSemanticMemory();
    res.json({
      working: memory.getWorkingTurn(),
      semantic,
      episodic: db.listEpisodicMemory(40),
      fts5Ready: db.fts5Ready,
      queryApplied: q || null
    });
  });

  app.post("/api/memory/semantic", requireAuth, (req, res) => {
    const category = typeof req.body?.category === "string" ? req.body.category.trim() : "";
    const ruleText = typeof req.body?.ruleText === "string" ? req.body.ruleText.trim() : "";
    const priority = req.body?.priority === "high" ? "high" : "normal";
    if (!category || !ruleText) {
      res.status(400).json({ error: "Category and preference text are required." });
      return;
    }
    const item = db.addSemanticMemory(category.slice(0, 40), ruleText.slice(0, 400), priority);
    db.appendAudit({
      event: "semantic_memory_added",
      tainted: false,
      outcome: "ok",
      detail: `[${item.category}] ${item.ruleText.slice(0, 80)}`
    });
    res.status(201).json({ item });
  });

  app.patch("/api/memory/semantic/:id", requireAuth, (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "Invalid memory ID." });
      return;
    }
    const body = req.body ?? {};
    const fields: {
      category?: string;
      ruleText?: string;
      priority?: "normal" | "high";
      active?: boolean;
    } = {};
    if (typeof body.category === "string") fields.category = body.category;
    if (typeof body.ruleText === "string") fields.ruleText = body.ruleText;
    if (body.priority === "high" || body.priority === "normal") fields.priority = body.priority;
    if (typeof body.active === "boolean") fields.active = body.active;

    const item = db.updateSemanticMemory(id, fields);
    if (!item) {
      res.status(404).json({ error: "Memory rule not found." });
      return;
    }
    res.json({ ok: true, item });
  });

  app.delete("/api/memory/semantic/:id", requireAuth, (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "Invalid memory ID." });
      return;
    }
    db.deleteSemanticMemory(id);
    res.json({ ok: true });
  });

  // ---- Workflows & Background Scheduler (Built-in + Custom CRUD) ----
  app.get("/api/workflows", requireAuth, (_req, res) => {
    const builtIn: WorkflowItem[] = CORE_WORKFLOWS.map((w) => ({ ...w, isCustom: false }));
    const custom = db.listCustomWorkflows();
    res.json({
      workflows: [...custom, ...builtIn],
      jobs: db.listScheduledJobs(),
      runs: db.listWorkflowRuns(40)
    });
  });

  app.post("/api/workflows", requireAuth, (req, res) => {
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

  app.put("/api/workflows/:id", requireAuth, (req, res) => {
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

  app.delete("/api/workflows/:id", requireAuth, (req, res) => {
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

  app.patch("/api/scheduler/:id", requireAuth, (req, res) => {
    db.toggleScheduledJob(req.params.id, Boolean(req.body?.enabled));
    res.json({ ok: true, jobs: db.listScheduledJobs() });
  });

  app.post("/api/scheduler/:id/run", requireAuth, (req, res) => {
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

  app.post("/api/workflows/:id/run", requireAuth, (req, res) => {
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
    res.status(202).json({ ok: true, turnId: started.turnId, sessionId: started.sessionId, workflow: wf });
  });

  // ---- PolicyEngine, Audit Log, Tools, MCP & Skills ----
  app.get("/api/policy", requireAuth, (_req, res) => {
    res.json({
      policy: policy.getConfig(),
      audit: db.listAudit(120)
    });
  });

  app.post("/api/policy/simulate", requireAuth, (req, res) => {
    const toolName = typeof req.body?.toolName === "string" ? req.body.toolName.trim() : "";
    const tainted = Boolean(req.body?.tainted);
    const args =
      req.body?.args && typeof req.body.args === "object"
        ? (req.body.args as Record<string, unknown>)
        : {};
    if (!toolName) {
      res.status(400).json({ error: "toolName is required." });
      return;
    }
    const evaluation = policy.evaluate({ toolName, args, tainted });
    res.json({ evaluation });
  });

  app.patch("/api/policy/tools/:toolName", requireAuth, (req, res) => {
    const toolName = String(req.params.toolName || "").trim();
    if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(toolName)) {
      res.status(400).json({ error: "Invalid tool name." });
      return;
    }
    const rawTier = req.body?.tier;
    if (rawTier !== null && rawTier !== 0 && rawTier !== 1 && rawTier !== 2) {
      res.status(400).json({ error: "Tier must be 0, 1, 2, or null to reset." });
      return;
    }
    if (rawTier === null) {
      db.deleteToolTierOverride(toolName);
      policy.setToolTierOverride(toolName, null);
    } else {
      db.setToolTierOverride(toolName, rawTier);
      policy.setToolTierOverride(toolName, rawTier);
    }
    db.appendAudit({
      event: "policy_tier_updated",
      tool: toolName,
      tier: rawTier === null ? null : rawTier,
      tainted: false,
      outcome: "ok",
      detail: rawTier === null ? "Reset to default tier" : `Set base tier to ${rawTier}`
    });
    const cleanEval = policy.evaluate({ toolName, args: {}, tainted: false });
    const taintedEval = policy.evaluate({ toolName, args: {}, tainted: true });
    res.json({
      ok: true,
      toolName,
      baseTier: cleanEval.baseTier,
      taintedTier: taintedEval.effectiveTier,
      blockedWhenTainted: !taintedEval.allowed,
      overridden: policy.hasToolTierOverride(toolName)
    });
  });

  app.put("/api/policy/repos", requireAuth, (req, res) => {
    const rawRepos: unknown[] = Array.isArray(req.body?.repos) ? req.body.repos : [];
    const repoPattern = /^[a-zA-Z0-9_.-]+\/([a-zA-Z0-9_.-]+|\*)$/;
    const cleanedSet = new Set<string>();
    for (const item of rawRepos) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (!repoPattern.test(trimmed)) {
        res.status(400).json({
          error: `Invalid repository format "${trimmed}". Use owner/repo or owner/*.`
        });
        return;
      }
      cleanedSet.add(trimmed);
    }
    const cleaned = Array.from(cleanedSet);
    db.setAppSetting("allowed_github_repos", cleaned);
    policy.setAllowedGithubRepos(cleaned);
    db.appendAudit({
      event: "policy_repos_updated",
      tainted: false,
      outcome: "ok",
      detail: cleaned.length > 0 ? cleaned.join(", ") : "Cleared all allowed repositories"
    });
    res.json({ ok: true, allowedGithubRepos: cleaned });
  });

  app.get("/api/mcp", requireAuth, async (_req, res) => {
    const skillsDir = path.join(rootDir, "skills");
    const skillFiles: Array<{ name: string; content: string }> = [];
    if (fs.existsSync(skillsDir)) {
      for (const entry of fs.readdirSync(skillsDir)) {
        const mdPath = path.join(skillsDir, entry, "SKILL.md");
        if (fs.existsSync(mdPath)) {
          skillFiles.push({
            name: `skills/${entry}/SKILL.md`,
            content: fs.readFileSync(mdPath, "utf8")
          });
        }
      }
    }
    if (fs.existsSync(config.openshell.policyPath)) {
      skillFiles.push({
        name: "config/openshell-policy.yaml",
        content: fs.readFileSync(config.openshell.policyPath, "utf8")
      });
    }

    const [openshell, fx] = await Promise.all([
      getOpenShellRuntimeInfo(config.openshell),
      harness.getRuntimeInfo()
    ]);

    res.json({
      servers: loadMcpConfigs(mcpConfigPath),
      liveServers: liveMcp.listServers(),
      fx,
      openshell,
      tools: guardedTools.map((t) => {
        const cleanEval = policy.evaluate({ toolName: t.name, args: {}, tainted: false });
        const taintedEval = policy.evaluate({ toolName: t.name, args: {}, tainted: true });
        return {
          name: t.name,
          description: t.description,
          executionLayer: t.executionLayer,
          idempotent: t.idempotent,
          baseTier: cleanEval.baseTier,
          taintedTier: taintedEval.effectiveTier,
          blockedWhenTainted: !taintedEval.allowed,
          untrustedSource: cleanEval.untrustedSource,
          overridden: policy.hasToolTierOverride(t.name)
        };
      }),
      skills: skillFiles
    });
  });

  app.post("/api/mcp/servers", requireAuth, async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    const prefix = typeof req.body?.prefix === "string" ? req.body.prefix.trim() : "";
    if (!url) {
      res.status(400).json({ error: "HTTPS MCP server URL is required." });
      return;
    }
    try {
      const server = await liveMcp.addAndConnect({ name, url, prefix });
      db.appendAudit({
        event: "live_mcp_connected",
        tainted: false,
        outcome: server.connected ? "ok" : "error",
        detail: `${server.name} (${server.toolCount} tools)`
      });
      res.status(201).json({ server, liveServers: liveMcp.listServers() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to add MCP server." });
    }
  });

  app.delete("/api/mcp/servers/:id", requireAuth, async (req, res) => {
    await liveMcp.removeServer(req.params.id);
    res.json({ ok: true, liveServers: liveMcp.listServers() });
  });

  // ---- Web Push Subscriptions ----
  app.get("/api/push/subscriptions", requireAuth, (_req, res) => {
    res.json({
      vapidPublicKey: config.vapidPublicKey || null,
      vapidConfigured: webPush.isVapidConfigured(),
      subscriptions: db.listPushSubscriptions()
    });
  });

  app.post("/api/push/subscribe", requireAuth, (req: AuthedRequest, res) => {
    const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint.trim() : "";
    const keys =
      req.body?.keys && typeof req.body.keys === "object"
        ? (req.body.keys as Record<string, string>)
        : {};
    if (!endpoint) {
      res.status(400).json({ error: "Push subscription endpoint is required." });
      return;
    }
    const sub = db.savePushSubscription(
      endpoint,
      keys,
      req.sessionDeviceLabel ?? "Registered Device"
    );
    res.status(201).json({ subscription: sub });
  });

  app.post("/api/push/test", requireAuth, (_req, res) => {
    const resInfo = webPush.notify({
      title: "Personal AI Bot v2 Test Alert",
      body: "Visible notification verified (RFC 8030 / iOS Safari compliant).",
      tag: "test-alert",
      url: "/"
    });
    res.json({ ok: true, ...resInfo });
  });

  // ---- Standalone v2 Starter Kit Inspector & Export ----
  app.get("/api/starter/files", requireAuth, (_req, res) => {
    res.json({ files: listStarterFiles(rootDir) });
  });

  app.get("/api/starter/file", requireAuth, (req, res) => {
    const target = typeof req.query.path === "string" ? req.query.path : "";
    const content = readStarterFileContent(rootDir, target);
    if (content === null) {
      res.status(404).json({ error: "Starter file not found." });
      return;
    }
    res.json({ path: target, content });
  });

  app.get("/api/starter/download", requireAuth, async (_req, res) => {
    try {
      const zipBuffer = await buildStarterZipBuffer(rootDir);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="personal-ai-bot-v2.zip"');
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to generate archive." });
    }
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

  app.listen(config.port, "0.0.0.0", () => {
    console.log(`Personal AI Bot v2 host daemon listening on http://0.0.0.0:${config.port}`);
    console.log(`SQLite WAL (${db.walMode}) initialized at ${db.dbPath} | FTS5=${db.fts5Ready}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start Personal AI Bot v2 server:", err);
  process.exit(1);
});
