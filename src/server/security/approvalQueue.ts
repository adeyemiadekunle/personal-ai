import crypto from "node:crypto";
import type { PendingApproval, RiskTier } from "../../shared/types.ts";
import type { AgentDatabase } from "../db/sqlite.ts";
import { hashCanonicalArgs, stableStringify } from "./policyEngine.ts";

export function buildActionChallengeBytes(pending: {
  actionId: string;
  tool: string;
  canonicalArgs: string;
  nonce: string;
  expiresAt: number;
}): Uint8Array<ArrayBuffer> {
  const payload = JSON.stringify({
    actionId: pending.actionId,
    tool: pending.tool,
    canonicalArgs: pending.canonicalArgs,
    nonce: pending.nonce,
    expiresAt: pending.expiresAt
  });
  const digest = crypto.createHash("sha256").update(payload).digest();
  const out = new Uint8Array(new ArrayBuffer(digest.byteLength));
  out.set(digest);
  return out;
}

export interface ApprovalResolution {
  approved: boolean;
  args: Record<string, unknown>;
}

interface InternalEntry {
  record: PendingApproval;
  resolve: (result: ApprovalResolution) => void;
  timer: NodeJS.Timeout;
  abortCleanup?: () => void;
}

/**
 * Transactional SQLite-backed ApprovalQueue.
 * Every pending action is written to `pending_approvals` in SQLite (WAL mode)
 * and unconditionally deleted on resolution, expiry, cancellation, or Tier 2 verification burn.
 */
export class ApprovalQueue {
  private readonly pending = new Map<string, InternalEntry>();
  private readonly ttlMs: number;
  private readonly db: AgentDatabase;
  private readonly onCreated: (record: PendingApproval) => void;
  private readonly onResolved: (record: PendingApproval) => void;

  constructor(
    ttlMs: number,
    db: AgentDatabase,
    onCreated: (record: PendingApproval) => void,
    onResolved: (record: PendingApproval) => void
  ) {
    this.ttlMs = ttlMs;
    this.db = db;
    this.onCreated = onCreated;
    this.onResolved = onResolved;
    // Clean any orphaned rows from prior daemon restarts
    this.db.clearAllPendingApprovals();
  }

  requestApproval(params: {
    turnId: string;
    tool: string;
    baseTier: RiskTier;
    effectiveTier: RiskTier;
    tainted: boolean;
    taintSources: string[];
    escalatedByTaint: boolean;
    args: Record<string, unknown>;
    reason: string;
    signal: AbortSignal;
  }): Promise<ApprovalResolution> {
    if (params.signal.aborted) {
      return Promise.resolve({ approved: false, args: params.args });
    }

    const now = Date.now();
    const actionId = crypto.randomUUID();
    const canonicalArgs = stableStringify(params.args);
    const argsHash = hashCanonicalArgs(canonicalArgs);
    const nonce = crypto.randomBytes(16).toString("base64url");
    const expiresAt = now + this.ttlMs;

    const challengeBytes = buildActionChallengeBytes({
      actionId,
      tool: params.tool,
      canonicalArgs,
      nonce,
      expiresAt
    });
    const challengeHex = Buffer.from(challengeBytes).toString("hex");

    const record: PendingApproval = {
      actionId,
      turnId: params.turnId,
      tool: params.tool,
      baseTier: params.baseTier,
      effectiveTier: params.effectiveTier,
      tainted: params.tainted,
      taintSources: [...params.taintSources],
      escalatedByTaint: params.escalatedByTaint,
      args: params.args,
      canonicalArgs,
      argsHash,
      challengeHex,
      reason: params.reason,
      nonce,
      createdAt: now,
      expiresAt,
      status: "pending"
    };

    this.db.insertPendingApproval(record);

    return new Promise<ApprovalResolution>((resolve) => {
      const timer = setTimeout(() => {
        this.finalize(record.actionId, "expired", false);
      }, this.ttlMs);

      const onAbort = () => {
        this.finalize(record.actionId, "cancelled", false);
      };
      params.signal.addEventListener("abort", onAbort, { once: true });

      this.pending.set(record.actionId, {
        record,
        resolve,
        timer,
        abortCleanup: () => params.signal.removeEventListener("abort", onAbort)
      });

      this.onCreated(record);
    });
  }

  get(actionId: string): PendingApproval | undefined {
    const entry = this.pending.get(actionId);
    if (!entry) return undefined;
    if (Date.now() > entry.record.expiresAt) {
      this.finalize(actionId, "expired", false);
      return undefined;
    }
    return entry.record;
  }

  listPending(): PendingApproval[] {
    const now = Date.now();
    const out: PendingApproval[] = [];
    for (const [id, entry] of this.pending.entries()) {
      if (now > entry.record.expiresAt) {
        this.finalize(id, "expired", false);
      } else {
        out.push(entry.record);
      }
    }
    return out;
  }

  /** Used only for Tier 1 approve/reject (with optional editedArgs) or rejecting any pending tier. */
  decide(
    actionId: string,
    approved: boolean,
    editedArgs?: Record<string, unknown>
  ): PendingApproval | null {
    const entry = this.pending.get(actionId);
    if (!entry) return null;
    if (approved && entry.record.effectiveTier === 2) {
      throw new Error("Tier 2 actions require WebAuthn biometric or 6-digit TOTP verification.");
    }
    if (approved && editedArgs && entry.record.effectiveTier === 1) {
      const mergedArgs = { ...entry.record.args, ...editedArgs };
      entry.record.args = mergedArgs;
      entry.record.canonicalArgs = stableStringify(mergedArgs);
      entry.record.argsHash = hashCanonicalArgs(entry.record.canonicalArgs);
    }
    return this.finalize(actionId, approved ? "approved" : "rejected", approved);
  }

  /** Called ONLY after WebAuthn signature or TOTP verification succeeds. Burns record immediately. */
  approveVerifiedTier2(actionId: string): PendingApproval | null {
    return this.finalize(actionId, "approved", true);
  }

  /** Single-use burn after failed verification to prevent replay or oracle reuse. */
  burn(actionId: string): PendingApproval | null {
    return this.finalize(actionId, "rejected", false);
  }

  cancelAll(): void {
    for (const id of [...this.pending.keys()]) {
      this.finalize(id, "cancelled", false);
    }
  }

  private finalize(
    actionId: string,
    status: PendingApproval["status"],
    approved: boolean
  ): PendingApproval | null {
    const entry = this.pending.get(actionId);
    if (!entry) return null;
    this.pending.delete(actionId);
    clearTimeout(entry.timer);
    entry.abortCleanup?.();
    entry.record.status = status;

    this.db.runTransaction(() => {
      this.db.deletePendingApproval(actionId);
      this.db.appendAudit({
        turnId: entry.record.turnId,
        actionId: entry.record.actionId,
        event: `approval_${status}`,
        tool: entry.record.tool,
        tier: entry.record.effectiveTier,
        tainted: entry.record.tainted,
        outcome: approved ? "ok" : status === "cancelled" ? "aborted" : "denied",
        detail: `argsHash=${entry.record.argsHash.slice(0, 12)}`
      });
    });

    this.onResolved(entry.record);
    entry.resolve({ approved, args: entry.record.args });
    return entry.record;
  }
}
