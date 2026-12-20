import type { Request } from "express";
import type { AgentHarness } from "./agent/fxAdapter.ts";
import type { AppConfig } from "./config/env.ts";
import type { AgentDatabase } from "./db/sqlite.ts";
import type { LiveMcpManager } from "./mcp/liveMcp.ts";
import type { WebPushDispatcher } from "./notifications/webPush.ts";
import type { MemoryManager } from "./orchestrator/memory.ts";
import type { ApprovalQueue } from "./security/approvalQueue.ts";
import type { PolicyEngine } from "./security/policyEngine.ts";
import type { TotpFallback } from "./security/totpFallback.ts";
import type { WebAuthnManager } from "./security/webauthn.ts";
import type { SseHub } from "./sse.ts";
import type { AgentTool } from "./tools/guardWrapper.ts";
import type {
  PromptDocumentAttachment,
  PromptImageAttachment,
  WorkflowItem
} from "../shared/types.ts";

export interface AuthedRequest extends Request {
  sessionDeviceLabel?: string;
}

export interface StartTurnOptions {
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

export type StartTurnResult =
  | { turnId: string; sessionId: string; runId?: string }
  | { error: string; status: number };

export interface AppContext {
  config: AppConfig;
  rootDir: string;
  mcpConfigPath: string;
  db: AgentDatabase;
  policy: PolicyEngine;
  sse: SseHub;
  memory: MemoryManager;
  webPush: WebPushDispatcher;
  webauthn: WebAuthnManager;
  totp: TotpFallback;
  queue: ApprovalQueue;
  harness: AgentHarness;
  liveMcp: LiveMcpManager;
  getGuardedTools: () => AgentTool[];
  resolveWorkflowById: (workflowId: string) => WorkflowItem | null;
  startTurn: (opts: StartTurnOptions) => StartTurnResult;
  abortActiveTurn: () => void;
}
