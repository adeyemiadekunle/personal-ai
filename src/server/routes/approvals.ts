import { Router } from "express";
import type { AppContext } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";

export function createApprovalsRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { db, memory, queue, webauthn, totp } = ctx;

  router.get("/api/approvals", requireAuth, (_req, res) => {
    res.json({
      approvals: queue.listPending(),
      workingTurn: memory.getWorkingTurn()
    });
  });

  router.get("/api/approvals/history", requireAuth, (_req, res) => {
    res.json({ history: db.listApprovalAudit(50) });
  });

  router.post("/api/approvals/batch-approve", requireAuth, (req, res) => {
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

  router.post("/api/approvals/:id/decide", requireAuth, (req, res) => {
    try {
      const editedArgs =
        req.body?.editedArgs &&
        typeof req.body.editedArgs === "object" &&
        !Array.isArray(req.body.editedArgs)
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

  router.post("/api/approvals/:id/webauthn/options", requireAuth, async (req, res) => {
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

  router.post("/api/approvals/:id/webauthn/verify", requireAuth, async (req, res) => {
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

  router.post("/api/approvals/:id/totp", requireAuth, (req, res) => {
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

  return router;
}
