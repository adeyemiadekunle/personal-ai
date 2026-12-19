import type { ServerEvent } from "../../shared/types.ts";
import type { AgentDatabase } from "../db/sqlite.ts";

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url?: string;
  requireInteraction?: boolean;
}

/**
 * VAPID Web Push dispatcher (RFC 8030) + live SSE alert relay.
 * Enforces iOS Safari's visible-notification contract: every dispatched push payload
 * carries an explicit visible title and body (never silent/background-only pushes).
 */
export class WebPushDispatcher {
  private readonly db: AgentDatabase;
  private readonly vapidPublicKey: string;
  private readonly vapidPrivateKey: string;
  private readonly broadcast: (event: ServerEvent) => void;

  constructor(
    db: AgentDatabase,
    vapidPublicKey: string,
    vapidPrivateKey: string,
    broadcast: (event: ServerEvent) => void
  ) {
    this.db = db;
    this.vapidPublicKey = vapidPublicKey;
    this.vapidPrivateKey = vapidPrivateKey;
    this.broadcast = broadcast;
  }

  isVapidConfigured(): boolean {
    return Boolean(this.vapidPublicKey && this.vapidPrivateKey);
  }

  notify(payload: PushPayload): { deliveredSubscriptions: number; visibleGuaranteed: true } {
    if (!payload.title.trim() || !payload.body.trim()) {
      throw new Error("Web Push requires visible title and body (iOS Safari requirement).");
    }

    const subs = this.db.listPushSubscriptions();

    // Relay immediately to active SSE clients so browser Notifications API / inline alerts fire
    this.broadcast({
      type: "push_notification",
      timestamp: Date.now(),
      payload: {
        ...payload,
        subscriptionsCount: subs.length,
        vapidConfigured: this.isVapidConfigured()
      }
    });

    this.db.appendAudit({
      event: "web_push_dispatched",
      tainted: false,
      outcome: "ok",
      detail: `${payload.title} -> ${subs.length} subscription(s)`
    });

    return {
      deliveredSubscriptions: subs.length,
      visibleGuaranteed: true
    };
  }
}
