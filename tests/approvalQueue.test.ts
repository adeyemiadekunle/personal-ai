import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentDatabase } from "../src/server/db/sqlite.ts";
import {
  ApprovalQueue,
  buildActionChallengeBytes
} from "../src/server/security/approvalQueue.ts";
import type { PendingApproval } from "../src/shared/types.ts";

function createFakeDb() {
  const rows = new Map<string, PendingApproval>();
  const audit: Array<Record<string, unknown>> = [];
  const db = {
    clearAllPendingApprovals: () => rows.clear(),
    insertPendingApproval: (record: PendingApproval) => rows.set(record.actionId, record),
    deletePendingApproval: (actionId: string) => rows.delete(actionId),
    appendAudit: (entry: Record<string, unknown>) => audit.push(entry),
    runTransaction: <T>(fn: () => T) => fn()
  } as unknown as AgentDatabase;
  return { db, rows, audit };
}

describe("ApprovalQueue", () => {
  it("builds deterministic 32-byte action challenge digests", () => {
    const base = {
      actionId: "act-1",
      tool: "gmail.send_message",
      canonicalArgs: '{"to":"a@b.com"}',
      nonce: "nonce123",
      expiresAt: 1_700_000_000_000
    };
    const d1 = buildActionChallengeBytes(base);
    const d2 = buildActionChallengeBytes(base);
    const d3 = buildActionChallengeBytes({ ...base, canonicalArgs: '{"to":"c@d.com"}' });
    assert.equal(d1.byteLength, 32);
    assert.deepEqual(d1, d2);
    assert.notDeepEqual(d1, d3);
  });

  it("approves Tier 1 actions with editedArgs and logs audit event", async () => {
    const { db, rows, audit } = createFakeDb();
    const created: PendingApproval[] = [];
    const resolved: PendingApproval[] = [];
    const queue = new ApprovalQueue(
      60_000,
      db,
      (r) => created.push(r),
      (r) => resolved.push(r)
    );

    const controller = new AbortController();
    const promise = queue.requestApproval({
      turnId: "turn-1",
      tool: "gmail.create_draft",
      baseTier: 1,
      effectiveTier: 1,
      tainted: false,
      taintSources: [],
      escalatedByTaint: false,
      args: { to: "a@b.com", subject: "Draft" },
      reason: "Needs approval",
      signal: controller.signal
    });

    assert.equal(created.length, 1);
    assert.equal(rows.size, 1);
    const id = created[0].actionId;

    queue.decide(id, true, { subject: "Edited Draft" });
    const result = await promise;
    assert.equal(result.approved, true);
    assert.deepEqual(result.args, { to: "a@b.com", subject: "Edited Draft" });
    assert.equal(rows.size, 0);
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].status, "approved");
    assert.equal(audit.length, 1);
    assert.equal(audit[0].event, "approval_approved");
  });

  it("rejects direct decide(approved=true) on Tier 2 actions", async () => {
    const { db } = createFakeDb();
    let createdId = "";
    const queue = new ApprovalQueue(
      60_000,
      db,
      (r) => {
        createdId = r.actionId;
      },
      () => {}
    );

    const controller = new AbortController();
    const promise = queue.requestApproval({
      turnId: "turn-2",
      tool: "shell.exec",
      baseTier: 2,
      effectiveTier: 2,
      tainted: false,
      taintSources: [],
      escalatedByTaint: false,
      args: { command: "ls" },
      reason: "High risk",
      signal: controller.signal
    });

    assert.throws(
      () => queue.decide(createdId, true),
      /Tier 2 actions require WebAuthn biometric or 6-digit TOTP verification/
    );

    queue.approveVerifiedTier2(createdId);
    const result = await promise;
    assert.equal(result.approved, true);
  });

  it("cancels pending approvals on AbortSignal", async () => {
    const { db, rows } = createFakeDb();
    const resolved: PendingApproval[] = [];
    const queue = new ApprovalQueue(
      60_000,
      db,
      () => {},
      (r) => resolved.push(r)
    );

    const controller = new AbortController();
    const promise = queue.requestApproval({
      turnId: "turn-3",
      tool: "workspace.write_file",
      baseTier: 1,
      effectiveTier: 1,
      tainted: false,
      taintSources: [],
      escalatedByTaint: false,
      args: { path: "a.txt", content: "hi" },
      reason: "Write file",
      signal: controller.signal
    });

    controller.abort();
    const result = await promise;
    assert.equal(result.approved, false);
    assert.equal(rows.size, 0);
    assert.equal(resolved[0].status, "cancelled");
  });

  it("burns single-use records after failed verification", async () => {
    const { db, rows } = createFakeDb();
    let createdId = "";
    const queue = new ApprovalQueue(
      60_000,
      db,
      (r) => {
        createdId = r.actionId;
      },
      () => {}
    );

    const controller = new AbortController();
    const promise = queue.requestApproval({
      turnId: "turn-4",
      tool: "gmail.send_message",
      baseTier: 2,
      effectiveTier: 2,
      tainted: false,
      taintSources: [],
      escalatedByTaint: false,
      args: { to: "x@y.com" },
      reason: "Send email",
      signal: controller.signal
    });

    queue.burn(createdId);
    const result = await promise;
    assert.equal(result.approved, false);
    assert.equal(rows.size, 0);
    assert.equal(queue.get(createdId), undefined);
  });
});
