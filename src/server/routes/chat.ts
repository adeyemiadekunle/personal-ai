import { Router } from "express";
import { synthesizeSpeechWav, transcribeVoiceAudio } from "../agent/geminiMedia.ts";
import type { AppContext } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";
import type {
  PromptDocumentAttachment,
  PromptImageAttachment
} from "../../shared/types.ts";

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

export function parseImages(raw: unknown): PromptImageAttachment[] {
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
}

export function parseDocuments(raw: unknown): PromptDocumentAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: PromptDocumentAttachment[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 120) : "document.txt";
    const mimeType =
      typeof rec.mimeType === "string" && rec.mimeType.trim()
        ? rec.mimeType.trim()
        : "text/plain";
    const encoding = rec.encoding === "base64" ? "base64" : "utf8";
    const content = typeof rec.content === "string" ? rec.content : "";
    if (!content) continue;
    if (mimeType === "application/pdf") {
      if (
        encoding !== "base64" ||
        content.length > 6_000_000 ||
        !/^[A-Za-z0-9+/=]+$/.test(content.trim())
      ) {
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
}

export function createChatRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { config, db, memory, harness, startTurn, abortActiveTurn } = ctx;

  router.get("/api/sessions", requireAuth, (_req, res) => {
    res.json({ sessions: db.listChatSessions(30) });
  });

  router.post("/api/sessions", requireAuth, (req, res) => {
    const title =
      typeof req.body?.title === "string" && req.body.title.trim()
        ? req.body.title.trim()
        : "New Session";
    const model = typeof req.body?.model === "string" ? req.body.model.trim() : config.fx.model;
    const effort = typeof req.body?.effort === "string" ? req.body.effort.trim() : "default";
    const session = db.createChatSession({ title, model, effort });
    res.status(201).json({ session });
  });

  router.get("/api/sessions/:id/messages", requireAuth, (req, res) => {
    const session = db.getChatSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found." });
      return;
    }
    res.json({ session, messages: db.listChatMessages(session.id) });
  });

  router.patch("/api/sessions/:id", requireAuth, (req, res) => {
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

  router.delete("/api/sessions/:id", requireAuth, (req, res) => {
    db.deleteChatSession(req.params.id);
    res.json({ ok: true });
  });

  router.post("/api/chat", requireAuth, (req, res) => {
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
  router.post("/api/voice/transcribe", requireAuth, async (req, res) => {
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

  router.post("/api/voice/speak", requireAuth, async (req, res) => {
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

  router.post("/api/chat/steer", requireAuth, async (req, res) => {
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

  router.post("/api/abort", requireAuth, (_req, res) => {
    abortActiveTurn();
    db.appendAudit({
      event: "global_kill_switch",
      tainted: Boolean(memory.getWorkingTurn()?.tainted),
      outcome: "aborted",
      detail: "Owner triggered global kill switch"
    });
    res.json({ ok: true });
  });

  router.post("/api/session/reset", requireAuth, (_req, res) => {
    harness.resetSession();
    res.json({ ok: true });
  });

  return router;
}
