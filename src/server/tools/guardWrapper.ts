import type { ExecutionLayer, WorkingTurnState } from "../../shared/types.ts";
import type { AgentDatabase } from "../db/sqlite.ts";
import type { ApprovalQueue } from "../security/approvalQueue.ts";
import type { PolicyEngine } from "../security/policyEngine.ts";

export interface ToolCallContext {
  signal: AbortSignal;
  turnState: WorkingTurnState;
  googleAccessToken?: string;
}

export interface AgentTool<TArgs = Record<string, unknown>, TResult = unknown> {
  /** Canonical policy name (e.g., "gmail.create_draft") */
  name: string;
  /** Safe model function identifier (e.g., "gmail_create_draft") */
  functionName: string;
  description: string;
  executionLayer: ExecutionLayer;
  idempotent: boolean;
  parameters: {
    type: "object";
    properties: Record<string, { type: string; description: string }>;
    required?: string[];
  };
  execute(args: TArgs, ctx: ToolCallContext): Promise<TResult>;
}

export interface GuardDeps {
  policy: PolicyEngine;
  queue: ApprovalQueue;
  db: AgentDatabase;
  onTaintChanged: (turnState: WorkingTurnState, sourceTool: string) => void;
  emitSensitivePause: (tool: string, matchedPattern: string, turnId: string) => void;
}

/**
 * Host-enforced tool wrapper. Runs PolicyEngine (AuthZ) BEFORE execution,
 * enforces prompt-injection taint propagation (never cleared by single approvals),
 * enforces idempotent: false on side effects, and gates Tier 1 / Tier 2 approvals.
 */
export function wrapToolWithGuard<TArgs extends Record<string, unknown>, TResult>(
  tool: AgentTool<TArgs, TResult>,
  deps: GuardDeps
): AgentTool<TArgs, TResult> {
  const staticEval = deps.policy.evaluate({
    toolName: tool.name,
    args: {},
    tainted: false
  });

  return {
    name: tool.name,
    functionName: tool.functionName,
    description: tool.description,
    executionLayer: staticEval.executionLayer,
    idempotent: tool.idempotent && staticEval.idempotent,
    parameters: tool.parameters,
    async execute(args: TArgs, ctx: ToolCallContext): Promise<TResult> {
      if (ctx.signal.aborted) {
        throw new Error(`Aborted before running ${tool.name}`);
      }

      // 1. Evaluate PolicyEngine (AuthZ) with current turn taint state & exact args
      const decision = deps.policy.evaluate({
        toolName: tool.name,
        args,
        tainted: ctx.turnState.tainted
      });

      // 2. Computer-use sensitive screen handback check
      if (tool.name.startsWith("computer.")) {
        const hit = deps.policy.detectSensitiveContext(JSON.stringify(args));
        if (hit) {
          deps.emitSensitivePause(tool.name, hit, ctx.turnState.turnId);
          deps.db.appendAudit({
            turnId: ctx.turnState.turnId,
            event: "sensitive_screen_pause",
            tool: tool.name,
            tier: 2,
            tainted: ctx.turnState.tainted,
            outcome: "denied",
            detail: `Matched sensitive pattern "${hit}". Control handed back to human.`
          });
          throw new Error(
            `Computer use paused: detected sensitive context ("${hit}"). Hand control back to the user.`
          );
        }
      }

      // 3. Hard block if PolicyEngine denies (out-of-scope resource or tainted blocklist)
      if (!decision.allowed) {
        deps.db.appendAudit({
          turnId: ctx.turnState.turnId,
          event: "policy_denied",
          tool: tool.name,
          tier: decision.effectiveTier,
          tainted: ctx.turnState.tainted,
          outcome: "denied",
          detail: decision.blockedReason ?? "Blocked by PolicyEngine"
        });
        throw new Error(decision.blockedReason ?? `PolicyEngine blocked ${tool.name}`);
      }

      // 4. Approval Gate for Tier 1 (tap) and Tier 2 (biometric WebAuthn or TOTP)
      if (decision.effectiveTier > 0) {
        const reason = decision.escalatedByTaint
          ? `Escalated from Tier ${decision.baseTier} to Tier 2 because this turn is tainted by untrusted data (${ctx.turnState.taintSources.join(", ")}). Action-bound WebAuthn or TOTP required.`
          : decision.effectiveTier === 2
            ? `Tier 2 serious action (${decision.matchedRule}) — action-bound WebAuthn biometric or 6-digit TOTP verification required.`
            : `Tier 1 reversible write (${decision.matchedRule}) — single-tap approval required.`;

        if (decision.escalatedByTaint) {
          deps.db.appendAudit({
            turnId: ctx.turnState.turnId,
            event: "taint_escalation",
            tool: tool.name,
            tier: 2,
            tainted: true,
            outcome: "escalated",
            detail: `Base Tier ${decision.baseTier} -> Effective Tier 2 (${ctx.turnState.taintSources.join(", ")})`
          });
        }

        const resolution = await deps.queue.requestApproval({
          turnId: ctx.turnState.turnId,
          tool: tool.name,
          baseTier: decision.baseTier,
          effectiveTier: decision.effectiveTier,
          tainted: ctx.turnState.tainted,
          taintSources: ctx.turnState.taintSources,
          escalatedByTaint: decision.escalatedByTaint,
          args,
          reason,
          signal: ctx.signal
        });

        if (!resolution.approved) {
          throw new Error(
            ctx.signal.aborted
              ? `Action ${tool.name} aborted by global kill switch.`
              : `Action ${tool.name} was rejected or expired.`
          );
        }

        // Re-check policy on edited Tier 1 arguments before execution
        const finalDecision = deps.policy.evaluate({
          toolName: tool.name,
          args: resolution.args,
          tainted: ctx.turnState.tainted
        });
        if (!finalDecision.allowed) {
          throw new Error(finalDecision.blockedReason ?? `Edited arguments blocked by PolicyEngine for ${tool.name}`);
        }
        args = resolution.args as TArgs;
      }

      if (ctx.signal.aborted) {
        throw new Error(`Aborted immediately before executing ${tool.name}`);
      }

      // 5. Execute the underlying tool
      const result = await tool.execute(args, ctx);
      ctx.turnState.toolsCalled.push(tool.name);

      // 6. Taint propagation: once an untrustedSource tool runs, the turn remains tainted
      // Human approval of a single action NEVER clears taint for the remainder of the turn.
      if (decision.untrustedSource) {
        ctx.turnState.tainted = true;
        if (!ctx.turnState.taintSources.includes(tool.name)) {
          ctx.turnState.taintSources.push(tool.name);
        }
        deps.onTaintChanged(ctx.turnState, tool.name);
        deps.db.appendAudit({
          turnId: ctx.turnState.turnId,
          event: "turn_tainted",
          tool: tool.name,
          tier: decision.effectiveTier,
          tainted: true,
          outcome: "escalated",
          detail: `Untrusted external source ingested via ${tool.name}. Tier 1 writes now escalate to Tier 2.`
        });
      }

      deps.db.appendAudit({
        turnId: ctx.turnState.turnId,
        event: "tool_executed",
        tool: tool.name,
        tier: decision.effectiveTier,
        tainted: ctx.turnState.tainted,
        outcome: "ok",
        detail: `layer=${decision.executionLayer} argsHash=${decision.argsHash.slice(0, 12)}`
      });

      return result;
    }
  };
}
