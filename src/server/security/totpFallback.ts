import crypto from "node:crypto";
import type { AgentDatabase } from "../db/sqlite.ts";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/g, "").replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function computeHotp(secret: Buffer, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", secret).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

function deriveKey(secretKeyHex: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(secretKeyHex)) {
    return Buffer.from(secretKeyHex, "hex");
  }
  throw new Error("SECRET_KEY_HEX must be a 32-byte hex string.");
}

const TOTP_FAILURES_KEY = "totp_failures";
const TOTP_LAST_USED_STEP_KEY = "totp_last_used_step";

/**
 * Rate-limited RFC 6238 TOTP fallback encrypted at rest with AES-256-GCM in SQLite.
 * Failure timestamps and the last accepted time step are persisted in `app_settings`
 * so lockouts survive restarts and codes cannot be replayed inside their ±1 step window.
 */
export class TotpFallback {
  private readonly db: AgentDatabase;
  private readonly secretKeyHex: string;
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(
    db: AgentDatabase,
    secretKeyHex: string,
    maxAttempts = 5,
    windowMs = 900_000
  ) {
    this.db = db;
    this.secretKeyHex = secretKeyHex;
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  beginSetup(accountLabel = "owner@personal-ai-bot"): {
    secret: string;
    otpauthUrl: string;
  } {
    const key = deriveKey(this.secretKeyHex);
    const rawSecret = crypto.randomBytes(20);
    const base32Secret = encodeBase32(rawSecret);

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(base32Secret, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();

    this.db.setTotp({
      encryptedSecret: `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`,
      enabled: false
    });
    this.db.setAppSetting(TOTP_LAST_USED_STEP_KEY, 0);

    const issuer = encodeURIComponent("PersonalAIBot");
    const label = encodeURIComponent(accountLabel);
    const otpauthUrl = `otpauth://totp/${issuer}:${label}?secret=${base32Secret}&issuer=${issuer}&digits=6&period=30`;
    return { secret: base32Secret, otpauthUrl };
  }

  confirmSetup(code: string): boolean {
    const rec = this.db.getTotp();
    if (!rec) return false;
    const matchedStep = this.verifyCodeInternal(rec.encryptedSecret, code);
    if (matchedStep === null) {
      this.recordFailure();
      return false;
    }
    this.db.setTotp({
      ...rec,
      enabled: true,
      verifiedAt: Date.now()
    });
    this.db.setAppSetting(TOTP_LAST_USED_STEP_KEY, matchedStep);
    this.clearFailures();
    return true;
  }

  isEnabled(): boolean {
    return Boolean(this.db.getTotp()?.enabled);
  }

  verify(code: string): { ok: boolean; lockedOut: boolean; retryAfterSec?: number } {
    const now = Date.now();
    const failures = this.getActiveFailures(now);
    if (failures.length >= this.maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((this.windowMs - (now - failures[0])) / 1000));
      return { ok: false, lockedOut: true, retryAfterSec };
    }

    const rec = this.db.getTotp();
    if (!rec?.enabled) {
      return { ok: false, lockedOut: false };
    }

    const lastUsedStep = this.getLastUsedStep();
    const matchedStep = this.verifyCodeInternal(rec.encryptedSecret, code);
    if (matchedStep !== null && matchedStep > lastUsedStep) {
      this.db.setAppSetting(TOTP_LAST_USED_STEP_KEY, matchedStep);
      this.clearFailures();
      return { ok: true, lockedOut: false };
    }

    const nextFailures = this.recordFailure(now);
    if (nextFailures.length >= this.maxAttempts) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((this.windowMs - (now - nextFailures[0])) / 1000)
      );
      return { ok: false, lockedOut: true, retryAfterSec };
    }
    return { ok: false, lockedOut: false };
  }

  private getActiveFailures(now: number): number[] {
    const saved = this.db.getAppSetting<unknown>(TOTP_FAILURES_KEY);
    if (!Array.isArray(saved)) return [];
    const active = saved.filter(
      (ts): ts is number => typeof ts === "number" && Number.isFinite(ts) && now - ts < this.windowMs
    );
    if (active.length !== saved.length) {
      this.db.setAppSetting(TOTP_FAILURES_KEY, active);
    }
    return active;
  }

  private recordFailure(now = Date.now()): number[] {
    const active = this.getActiveFailures(now);
    active.push(now);
    this.db.setAppSetting(TOTP_FAILURES_KEY, active);
    return active;
  }

  private clearFailures(): void {
    this.db.setAppSetting(TOTP_FAILURES_KEY, []);
  }

  private getLastUsedStep(): number {
    const saved = this.db.getAppSetting<unknown>(TOTP_LAST_USED_STEP_KEY);
    return typeof saved === "number" && Number.isFinite(saved) ? saved : 0;
  }

  private verifyCodeInternal(encryptedSecret: string, code: string): number | null {
    const sanitized = code.trim();
    if (!/^\d{6}$/.test(sanitized)) return null;

    try {
      const key = deriveKey(this.secretKeyHex);
      const [ivHex, tagHex, dataHex] = encryptedSecret.split(":");
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
      decipher.setAuthTag(Buffer.from(tagHex, "hex"));
      const base32 = Buffer.concat([
        decipher.update(Buffer.from(dataHex, "hex")),
        decipher.final()
      ]).toString("utf8");

      const secret = decodeBase32(base32);
      const currentStep = Math.floor(Date.now() / 30_000);
      const incoming = Buffer.from(sanitized, "utf8");

      for (const drift of [-1, 0, 1]) {
        const candidateStep = currentStep + drift;
        const candidate = Buffer.from(computeHotp(secret, candidateStep), "utf8");
        if (candidate.length === incoming.length && crypto.timingSafeEqual(candidate, incoming)) {
          return candidateStep;
        }
      }
      return null;
    } catch {
      return null;
    }
  }
}
