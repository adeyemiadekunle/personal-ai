import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ExecutionLayer,
  PolicyEvaluation,
  RiskPolicyConfig,
  RiskTier
} from "../../shared/types.ts";

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function hashCanonicalArgs(canonicalArgs: string): string {
  return crypto.createHash("sha256").update(canonicalArgs).digest("hex");
}

/**
 * Dedicated Authorization (AuthZ) engine completely separated from Authentication (AuthN).
 * Evaluates resource scope, base risk tier, argument integrity hash, and prompt-injection taint rules.
 */
export class PolicyEngine {
  private readonly policy: RiskPolicyConfig;
  private readonly allowedRepos: Set<string>;
  private readonly workspaceDir: string;
  private readonly tierOverrides = new Map<string, RiskTier>();

  constructor(policyPath: string, allowedGithubRepos: string[], workspaceDir: string) {
    const raw = fs.readFileSync(policyPath, "utf8");
    const parsed = JSON.parse(raw) as RiskPolicyConfig;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (parsed.defaultTier !== 0 && parsed.defaultTier !== 1 && parsed.defaultTier !== 2) ||
      typeof parsed.defaultIdempotent !== "boolean" ||
      !Array.isArray(parsed.rules) ||
      !parsed.taintEscalation ||
      !Array.isArray(parsed.taintEscalation.blockToolsWhenTainted) ||
      !Array.isArray(parsed.sensitiveScreenPatterns)
    ) {
      throw new Error(`Invalid risk policy schema in ${policyPath}.`);
    }
    this.policy = parsed;
    const mergedRepos = new Set([
      ...(this.policy.allowedGithubRepos ?? []),
      ...allowedGithubRepos
    ]);
    this.allowedRepos = mergedRepos;
    this.workspaceDir = path.resolve(workspaceDir);
  }

  loadTierOverrides(overrides: Record<string, RiskTier>): void {
    this.tierOverrides.clear();
    for (const [toolName, tier] of Object.entries(overrides)) {
      if (tier === 0 || tier === 1 || tier === 2) {
        this.tierOverrides.set(toolName, tier);
      }
    }
  }

  setToolTierOverride(toolName: string, tier: RiskTier | null): void {
    if (tier === null) {
      this.tierOverrides.delete(toolName);
    } else {
      this.tierOverrides.set(toolName, tier);
    }
  }

  hasToolTierOverride(toolName: string): boolean {
    return this.tierOverrides.has(toolName);
  }

  setAllowedGithubRepos(repos: string[]): void {
    this.allowedRepos.clear();
    for (const r of repos) {
      const cleaned = r.trim();
      if (cleaned) this.allowedRepos.add(cleaned);
    }
  }

  private isRepoAllowed(repo: string): boolean {
    if (this.allowedRepos.has(repo)) return true;
    for (const allowed of this.allowedRepos) {
      if (this.matchesPattern(allowed, repo)) return true;
    }
    return false;
  }

  getConfig(): RiskPolicyConfig {
    return {
      ...this.policy,
      allowedGithubRepos: [...this.allowedRepos]
    };
  }

  evaluate(params: {
    toolName: string;
    args: Record<string, unknown>;
    tainted: boolean;
  }): PolicyEvaluation {
    const canonicalArgs = stableStringify(params.args);
    const argsHash = hashCanonicalArgs(canonicalArgs);

    let baseTier: RiskTier = this.policy.defaultTier;
    let idempotent = this.policy.defaultIdempotent;
    let untrustedSource = false;
    let executionLayer: ExecutionLayer = 4;
    let matchedRule = "default-fail-closed";

    for (const rule of this.policy.rules) {
      if (this.matchesPattern(rule.match, params.toolName)) {
        baseTier = rule.tier;
        idempotent = rule.idempotent;
        untrustedSource = Boolean(rule.untrustedSource);
        executionLayer = rule.executionLayer ?? 2;
        matchedRule = rule.match;
        break;
      }
    }

    const userOverride = this.tierOverrides.get(params.toolName);
    if (userOverride !== undefined) {
      baseTier = userOverride;
      matchedRule = `override:${params.toolName}`;
    }

    // 1. Resource scope checks (GitHub allowlist & filesystem workspace confinement)
    if (params.toolName.startsWith("github.") && typeof params.args.repo === "string") {
      const repo = params.args.repo.trim();
      if (repo && !this.isRepoAllowed(repo)) {
        return {
          allowed: false,
          blockedReason: `Repository "${repo}" is outside allowedGithubRepos scope.`,
          baseTier,
          effectiveTier: 2,
          escalatedByTaint: false,
          idempotent: false,
          untrustedSource,
          executionLayer,
          matchedRule,
          canonicalArgs,
          argsHash
        };
      }
    }

    if (
      params.toolName.startsWith("fs.") ||
      params.toolName.startsWith("shell.") ||
      params.toolName.startsWith("workspace.")
    ) {
      for (const argKey of ["path", "relativePath", "subDir"] as const) {
        const candidate = params.args[argKey];
        if (typeof candidate !== "string" || !candidate.trim()) continue;
        if (candidate.includes("\0")) {
          return {
            allowed: false,
            blockedReason: `Path "${candidate}" contains an invalid null byte.`,
            baseTier,
            effectiveTier: 2,
            escalatedByTaint: false,
            idempotent: false,
            untrustedSource,
            executionLayer,
            matchedRule,
            canonicalArgs,
            argsHash
          };
        }
        const targetPath = path.resolve(this.workspaceDir, candidate);
        if (
          (argKey !== "path" && path.isAbsolute(candidate)) ||
          (targetPath !== this.workspaceDir && !targetPath.startsWith(this.workspaceDir + path.sep))
        ) {
          return {
            allowed: false,
            blockedReason: `Path "${candidate}" escapes confined workspace directory.`,
            baseTier,
            effectiveTier: 2,
            escalatedByTaint: false,
            idempotent: false,
            untrustedSource,
            executionLayer,
            matchedRule,
            canonicalArgs,
            argsHash
          };
        }
      }
    }

    // 2. Prompt-injection taint enforcement
    let effectiveTier: RiskTier = baseTier;
    let escalatedByTaint = false;

    if (params.tainted) {
      for (const blockedPattern of this.policy.taintEscalation.blockToolsWhenTainted) {
        if (this.matchesPattern(blockedPattern, params.toolName)) {
          return {
            allowed: false,
            blockedReason: `Blocked by PolicyEngine: "${params.toolName}" is prohibited during a tainted turn (${blockedPattern}).`,
            baseTier,
            effectiveTier: 2,
            escalatedByTaint: true,
            idempotent: false,
            untrustedSource,
            executionLayer,
            matchedRule,
            canonicalArgs,
            argsHash
          };
        }
      }

      if (this.policy.taintEscalation.escalateTier1ToTier2 && baseTier === 1) {
        effectiveTier = 2;
        escalatedByTaint = true;
      }
    }

    return {
      allowed: true,
      baseTier,
      effectiveTier,
      escalatedByTaint,
      idempotent,
      untrustedSource,
      executionLayer,
      matchedRule,
      canonicalArgs,
      argsHash
    };
  }

  detectSensitiveContext(text: string): string | null {
    const lower = text.toLowerCase();
    for (const pattern of this.policy.sensitiveScreenPatterns) {
      if (lower.includes(pattern.toLowerCase())) {
        return pattern;
      }
    }
    return null;
  }

  private matchesPattern(pattern: string, value: string): boolean {
    if (pattern.endsWith("*")) {
      return value.startsWith(pattern.slice(0, -1));
    }
    return pattern === value;
  }
}
