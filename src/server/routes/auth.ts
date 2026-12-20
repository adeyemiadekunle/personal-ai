import { Router } from "express";
import type { AppContext, AuthedRequest } from "../context.ts";
import {
  createRequireAuth,
  extractBearer,
  timingSafeStringEqual
} from "../middleware/auth.ts";

const AUTH_RATE_LIMIT_MAX = 10;
const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60_000;

function createSlidingWindowLimiter(maxAttempts: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return {
    check(key: string): { allowed: boolean; retryAfterSec?: number } {
      const now = Date.now();
      const active = (buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
      if (active.length === 0) {
        buckets.delete(key);
        return { allowed: true };
      }
      buckets.set(key, active);
      if (active.length >= maxAttempts) {
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - active[0])) / 1000));
        return { allowed: false, retryAfterSec };
      }
      return { allowed: true };
    },
    recordFailure(key: string): void {
      const now = Date.now();
      const active = (buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
      active.push(now);
      buckets.set(key, active);
    },
    clear(key: string): void {
      buckets.delete(key);
    }
  };
}

export function createAuthRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { config, db, sse, webPush, webauthn, totp } = ctx;
  const authLimiter = createSlidingWindowLimiter(AUTH_RATE_LIMIT_MAX, AUTH_RATE_LIMIT_WINDOW_MS);

  // ---- Public Auth & Health Status ----
  router.get("/api/auth/status", (req, res) => {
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
  router.post("/api/auth/claim", (req, res) => {
    const clientKey = `claim:${req.ip || "unknown"}`;
    const limit = authLimiter.check(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many claim attempts. Try again in ${limit.retryAfterSec ?? 60}s.`
      });
      return;
    }
    if (config.ownerPasscodeEnv) {
      authLimiter.recordFailure(clientKey);
      res.status(409).json({ error: "Host passcode is configured via OWNER_PASSCODE environment variable." });
      return;
    }
    if (db.hasOwnerCredential()) {
      authLimiter.recordFailure(clientKey);
      res.status(409).json({ error: "Host owner credential has already been claimed. Sign in instead." });
      return;
    }
    const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
    const deviceLabel =
      typeof req.body?.deviceLabel === "string" && req.body.deviceLabel.trim()
        ? req.body.deviceLabel.trim().slice(0, 64)
        : "Primary Device";

    if (passcode.length < 6) {
      authLimiter.recordFailure(clientKey);
      res.status(400).json({ error: "Choose an owner passcode of at least 6 characters." });
      return;
    }

    const ok = db.claimOwnerPasscode(passcode, deviceLabel);
    if (!ok) {
      authLimiter.recordFailure(clientKey);
      res.status(409).json({ error: "Owner credential already claimed." });
      return;
    }

    authLimiter.clear(clientKey);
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
  router.post("/api/auth/login/passcode", (req, res) => {
    const clientKey = `passcode:${req.ip || "unknown"}`;
    const limit = authLimiter.check(clientKey);
    if (!limit.allowed) {
      db.appendAudit({
        event: "login_passcode_ratelimited",
        tainted: false,
        outcome: "denied",
        detail: `ip=${req.ip || "unknown"}`
      });
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${limit.retryAfterSec ?? 60}s.`
      });
      return;
    }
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
      authLimiter.recordFailure(clientKey);
      db.appendAudit({
        event: "login_passcode_failed",
        tainted: false,
        outcome: "denied",
        detail: deviceLabel
      });
      res.status(403).json({ error: "Invalid owner passcode." });
      return;
    }

    authLimiter.clear(clientKey);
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
  router.post("/api/auth/login/webauthn/options", async (req, res) => {
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const data = await webauthn.createLoginOptions(origin);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to build login options." });
    }
  });

  router.post("/api/auth/login/webauthn/verify", async (req, res) => {
    const clientKey = `webauthn:${req.ip || "unknown"}`;
    const limit = authLimiter.check(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many passkey attempts. Try again in ${limit.retryAfterSec ?? 60}s.`
      });
      return;
    }
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const { handle, response } = req.body ?? {};
      const passkey = await webauthn.verifyLogin(String(handle ?? ""), response, origin);
      authLimiter.clear(clientKey);
      const token = db.createSession(passkey.label, config.sessionTtlMs);
      db.appendAudit({
        event: "login_webauthn_ok",
        tainted: false,
        outcome: "ok",
        detail: passkey.label
      });
      res.json({ ok: true, token, deviceLabel: passkey.label });
    } catch (err) {
      authLimiter.recordFailure(clientKey);
      db.appendAudit({
        event: "login_webauthn_failed",
        tainted: false,
        outcome: "denied",
        detail: err instanceof Error ? err.message : "Passkey login failed"
      });
      res.status(403).json({ error: err instanceof Error ? err.message : "Passkey login failed." });
    }
  });

  // SSE stream authenticated via short-lived single-use ticket
  router.get("/api/events", (req, res) => {
    const ticket = typeof req.query.ticket === "string" ? req.query.ticket : undefined;
    const valid = sse.consumeTicket(ticket);
    if (!valid) {
      res.status(401).json({ error: "Valid SSE stream ticket required." });
      return;
    }
    sse.addClient(res);
  });

  // ---- Authenticated Auth Routes ----
  router.post("/api/auth/logout", requireAuth, (req, res) => {
    const token = extractBearer(req);
    if (token) db.revokeSession(token);
    res.json({ ok: true });
  });

  router.post("/api/events/ticket", requireAuth, (req: AuthedRequest, res) => {
    const ticket = sse.issueTicket(req.sessionDeviceLabel ?? "Session");
    res.json({ ticket });
  });

  // Passkey Enrollment (Authenticated)
  router.get("/api/auth/passkeys", requireAuth, (_req, res) => {
    res.json({ passkeys: db.listPasskeys() });
  });

  router.post("/api/auth/passkeys/options", requireAuth, async (req, res) => {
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

  router.post("/api/auth/passkeys/verify", requireAuth, async (req, res) => {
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

  router.delete("/api/auth/passkeys/:id", requireAuth, (req, res) => {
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
  router.post("/api/auth/totp/setup", requireAuth, (_req, res) => {
    try {
      const setup = totp.beginSetup();
      res.json(setup);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "TOTP setup failed." });
    }
  });

  router.post("/api/auth/totp/confirm", requireAuth, (req, res) => {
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

  return router;
}
