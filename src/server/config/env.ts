import crypto from "node:crypto";
import path from "node:path";

export interface OpenShellConfig {
  gateway: string;
  oidcToken: string;
  workspace: string;
  sandboxName: string;
  image: string;
  policyPath: string;
}

export interface FxConfig {
  model: string;
  durability: "local" | "memory";
  sessionsDir: string;
}

export interface AppConfig {
  host: string;
  port: number;
  rpID: string;
  rpName: string;
  origin: string;
  dataDir: string;
  workspaceDir: string;
  approvalTtlMs: number;
  totpMaxAttempts: number;
  totpWindowMs: number;
  secretKeyHex: string;
  usingEphemeralSecretKey: boolean;
  sessionTtlMs: number;
  ownerPasscodeEnv: string;
  allowedGithubRepos: string[];
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  geminiApiKey: string;
  githubToken: string;
  fx: FxConfig;
  openshell: OpenShellConfig;
}

function parseIntOrDefault(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32).toString("hex");

export function loadConfig(): AppConfig {
  const host = process.env.HOST?.trim() || "127.0.0.1";
  const port = parseIntOrDefault(process.env.PORT, 3000);
  const appUrl = process.env.APP_URL?.trim();

  let origin = process.env.WEBAUTHN_ORIGIN?.trim() || appUrl || `http://localhost:${port}`;
  origin = origin.replace(/\/+$/, "");

  let rpID = process.env.WEBAUTHN_RP_ID?.trim() || "";
  if (!rpID) {
    try {
      rpID = new URL(origin).hostname;
    } catch {
      rpID = "localhost";
    }
  }

  if (rpID.includes("://") || rpID.includes(":")) {
    throw new Error(
      `WEBAUTHN_RP_ID must be a bare hostname with no scheme or port (got "${rpID}").`
    );
  }

  const rawKey = process.env.SECRET_KEY_HEX?.trim() || "";
  const hasValidSecretKey = /^[0-9a-fA-F]{64}$/.test(rawKey);
  const secretKeyHex = hasValidSecretKey ? rawKey : EPHEMERAL_FALLBACK_KEY;
  if (!hasValidSecretKey) {
    console.warn(
      "[config] SECRET_KEY_HEX is missing or invalid (expected 64 hex chars). " +
        "Using an ephemeral key — encrypted TOTP secrets will NOT persist across restarts."
    );
  }

  const allowedReposRaw =
    process.env.ALLOWED_GITHUB_REPOS?.trim() || "owner/personal-ai-bot,owner/fx-workspace";
  const allowedGithubRepos = allowedReposRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const dataDir = path.resolve(process.env.DATA_DIR?.trim() || "./data");
  const fxDurability = process.env.FX_DURABILITY?.trim().toLowerCase() === "memory" ? "memory" : "local";

  return {
    host,
    port,
    rpID,
    rpName: process.env.WEBAUTHN_RP_NAME?.trim() || "Personal AI Bot",
    origin,
    dataDir,
    workspaceDir: path.resolve(process.env.ALLOWED_WORKSPACE_DIR?.trim() || "./workspace"),
    approvalTtlMs: parseIntOrDefault(process.env.APPROVAL_TTL_MS, 120_000),
    totpMaxAttempts: parseIntOrDefault(process.env.TOTP_MAX_ATTEMPTS, 5),
    totpWindowMs: parseIntOrDefault(process.env.TOTP_WINDOW_MS, 900_000),
    secretKeyHex,
    usingEphemeralSecretKey: !hasValidSecretKey,
    sessionTtlMs: parseIntOrDefault(process.env.SESSION_TTL_MS, 1000 * 60 * 60 * 24 * 7),
    ownerPasscodeEnv: process.env.OWNER_PASSCODE?.trim() || "",
    allowedGithubRepos,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim() || "",
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY?.trim() || "",
    vapidSubject: process.env.VAPID_SUBJECT?.trim() || "mailto:owner@example.com",
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || "",
    githubToken: process.env.GITHUB_MCP_TOKEN?.trim() || "",
    fx: {
      model: process.env.FX_MODEL?.trim() || "gemini-helium",
      durability: fxDurability,
      sessionsDir: path.resolve(
        process.env.FX_SESSIONS_DIR?.trim() || path.join(dataDir, "fx-sessions")
      )
    },
    openshell: {
      gateway: process.env.OPENSHELL_GATEWAY?.trim() || "",
      oidcToken: process.env.OPENSHELL_TOKEN?.trim() || "",
      workspace: process.env.OPENSHELL_WORKSPACE?.trim() || "default",
      sandboxName: process.env.OPENSHELL_SANDBOX_NAME?.trim() || "personal-ai-bot-sandbox",
      image: process.env.OPENSHELL_IMAGE?.trim() || "ubuntu:24.04",
      policyPath: path.resolve(
        process.env.OPENSHELL_POLICY_PATH?.trim() || "./config/openshell-policy.yaml"
      )
    }
  };
}
