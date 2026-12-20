import { Router } from "express";
import type { AppContext } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";

export function createMemoryRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { db, memory } = ctx;

  router.get("/api/memory", requireAuth, (req, res) => {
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

  router.post("/api/memory/semantic", requireAuth, (req, res) => {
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

  router.patch("/api/memory/semantic/:id", requireAuth, (req, res) => {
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

  router.delete("/api/memory/semantic/:id", requireAuth, (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "Invalid memory ID." });
      return;
    }
    db.deleteSemanticMemory(id);
    res.json({ ok: true });
  });

  return router;
}
