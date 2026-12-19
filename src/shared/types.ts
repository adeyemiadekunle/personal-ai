export type RiskTier = 0 | 1 | 2;
export type ExecutionLayer = 1 | 2 | 3 | 4;

export interface RiskRule {
  match: string;
  tier: RiskTier;
  idempotent: boolean;
  untrustedSource?: boolean;
  executionLayer?: ExecutionLayer;
}

export interface RiskPolicyConfig {
  defaultTier: RiskTier;
  defaultIdempotent: boolean;
  notes?: string;
  taintEscalation: {
    escalateTier1ToTier2: boolean;
    blockToolsWhenTainted: string[];
  };
  allowedGithubRepos: string[];
  rules: RiskRule[];
  sensitiveScreenPatterns: string[];
}

export interface PolicyEvaluation {
  allowed: boolean;
  blockedReason?: string;
  baseTier: RiskTier;
  effectiveTier: RiskTier;
  escalatedByTaint: boolean;
  idempotent: boolean;
  untrustedSource: boolean;
  executionLayer: ExecutionLayer;
  matchedRule: string;
  canonicalArgs: string;
  argsHash: string;
}

export interface WorkingTurnState {
  turnId: string;
  prompt: string;
  workflowId?: string;
  tainted: boolean;
  taintSources: string[];
  toolsCalled: string[];
  startedAt: number;
  active: boolean;
}

export interface PendingApproval {
  actionId: string;
  turnId: string;
  tool: string;
  baseTier: RiskTier;
  effectiveTier: RiskTier;
  tainted: boolean;
  taintSources: string[];
  escalatedByTaint: boolean;
  args: Record<string, unknown>;
  canonicalArgs: string;
  argsHash: string;
  challengeHex: string;
  reason: string;
  nonce: string;
  createdAt: number;
  expiresAt: number;
  status: "pending" | "approved" | "rejected" | "expired" | "cancelled";
}

export interface PasskeyRecord {
  id: string;
  label: string;
  publicKeyBase64: string;
  counter: number;
  transports?: string[];
  createdAt: number;
}

export interface AuditEntry {
  id?: number;
  timestamp: string;
  turnId?: string | null;
  actionId?: string | null;
  event: string;
  tool?: string | null;
  tier?: RiskTier | null;
  tainted: boolean;
  outcome: "ok" | "denied" | "error" | "aborted" | "escalated";
  detail?: string | null;
}

export interface SemanticMemoryItem {
  id: number;
  category: string;
  ruleText: string;
  priority: "normal" | "high";
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface EpisodicMemoryItem {
  id: number;
  turnId: string;
  workflow: string;
  summary: string;
  toolsUsed: string[];
  tainted: boolean;
  createdAt: number;
}

export interface ScheduledJob {
  id: string;
  name: string;
  workflowId: string;
  cronLabel: string;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
  lastStatus: string;
}

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  deviceLabel: string;
  createdAt: number;
}

export interface McpServerConfig {
  id: string;
  layer: ExecutionLayer;
  layerName: string;
  transport: "http" | "stdio";
  url?: string;
  command?: string;
  args?: string[];
  enabled: boolean;
  authEnv?: string;
  authType?: "bearer" | "oauth2" | "none";
  notes?: string;
}

export interface TokenUsageSummary {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
}

export interface PromptImageAttachment {
  name: string;
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  data: string;
}

export interface PromptDocumentAttachment {
  name: string;
  mimeType: string;
  encoding: "utf8" | "base64";
  content: string;
  sizeBytes?: number;
}

export interface WorkspaceFileEntry {
  path: string;
  name: string;
  kind: "file" | "dir";
  sizeBytes: number;
  updatedAt: number;
}

export interface WorkflowItem {
  id: string;
  name: string;
  summary: string;
  defaultPrompt: string;
  expectedLayers: string;
  securityNote: string;
  isCustom: boolean;
  scheduleLabel?: string;
  intervalMinutes?: number | null;
  enabled?: boolean;
  jobId?: string | null;
}

export interface ChatSession {
  id: string;
  fxSessionId: string | null;
  title: string;
  model: string;
  effort: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoredTranscriptItem {
  id: string;
  sessionId: string;
  kind: "user" | "assistant" | "tool" | "taint" | "system" | "error";
  title?: string;
  text: string;
  meta?: string;
  usage?: TokenUsageSummary | null;
  timestamp: number;
}

export interface WorkflowRunRecord {
  id: string;
  jobId: string | null;
  workflowId: string;
  workflowName: string;
  trigger: "manual" | "scheduled";
  status: "running" | "completed" | "failed" | "aborted";
  summary: string;
  startedAt: number;
  finishedAt: number | null;
}

export interface LiveMcpServerRecord {
  id: string;
  name: string;
  url: string;
  prefix: string;
  enabled: boolean;
  connected: boolean;
  toolCount: number;
  lastError: string | null;
  createdAt: number;
}

export interface ServerEvent {
  type:
    | "status"
    | "turn_started"
    | "taint_changed"
    | "assistant_chunk"
    | "assistant_done"
    | "tool_start"
    | "tool_result"
    | "approval_required"
    | "approval_resolved"
    | "sensitive_pause"
    | "push_notification"
    | "steer_accepted"
    | "workflow_run_updated"
    | "error"
    | "aborted";
  payload: Record<string, unknown>;
  timestamp: number;
}

export interface AuthStatus {
  claimed: boolean;
  hasEnvPasscode: boolean;
  authenticated: boolean;
  deviceLabel?: string;
  passkeysCount: number;
  totpEnabled: boolean;
  webauthnRpId: string;
  webauthnOrigin: string;
  sqliteWalMode: string;
  fts5Ready: boolean;
  vapidConfigured: boolean;
  geminiConfigured: boolean;
  githubTokenConfigured: boolean;
}
