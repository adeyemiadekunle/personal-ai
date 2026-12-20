import { Router } from "express";
import type { AppContext, AuthedRequest } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";

export function createPushRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { config, db, webPush } = ctx;

  router.get("/api/push/subscriptions", requireAuth, (_req, res) => {
    res.json({
      vapidPublicKey: config.vapidPublicKey || null,
      vapidConfigured: webPush.isVapidConfigured(),
      subscriptions: db.listPushSubscriptions()
    });
  });

  router.post("/api/push/subscribe", requireAuth, (req: AuthedRequest, res) => {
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

  router.post("/api/push/test", requireAuth, (_req, res) => {
    const resInfo = webPush.notify({
      title: "Personal AI Bot v2 Test Alert",
      body: "Visible notification verified (RFC 8030 / iOS Safari compliant).",
      tag: "test-alert",
      url: "/"
    });
    res.json({ ok: true, ...resInfo });
  });

  return router;
}
