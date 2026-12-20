import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import type { AppContext } from "../context.ts";
import { loadMcpConfigs } from "../mcp/registry.ts";
import { createRequireAuth } from "../middleware/auth.ts";
import { getOpenShellRuntimeInfo } from "../tools/shellSandbox.ts";

export function createPolicyRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { config, rootDir, mcpConfigPath, db, policy, harness, liveMcp, getGuardedTools } = ctx;

  router.get("/api/policy", requireAuth, (_req, res) => {
    res.json({
      policy: policy.getConfig(),
      audit: db.listAudit(120)
    });
  });

  router.post("/api/policy/simulate", requireAuth, (req, res) => {
    const toolName = typeof req.body?.toolName === "string" ? req.body.toolName.trim() : "";
    const tainted = Boolean(req.body?.tainted);
    const args =
      req.body?.args && typeof req.body.args === "object"
        ? (req.body.args as Record<string, unknown>)
        : {};
    if (!toolName) {
      res.status(400).json({ error: "toolName is required." });
      return;
    }
    const evaluation = policy.evaluate({ toolName, args, tainted });
    res.json({ evaluation });
  });

  router.patch("/api/policy/tools/:toolName", requireAuth, (req, res) => {
    const toolName = String(req.params.toolName || "").trim();
    if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(toolName)) {
      res.status(400).json({ error: "Invalid tool name." });
      return;
    }
    const rawTier = req.body?.tier;
    if (rawTier !== null && rawTier !== 0 && rawTier !== 1 && rawTier !== 2) {
      res.status(400).json({ error: "Tier must be 0, 1, 2, or null to reset." });
      return;
    }
    if (rawTier === null) {
      db.deleteToolTierOverride(toolName);
      policy.setToolTierOverride(toolName, null);
    } else {
      db.setToolTierOverride(toolName, rawTier);
      policy.setToolTierOverride(toolName, rawTier);
    }
    db.appendAudit({
      event: "policy_tier_updated",
      tool: toolName,
      tier: rawTier === null ? null : rawTier,
      tainted: false,
      outcome: "ok",
      detail: rawTier === null ? "Reset to default tier" : `Set base tier to ${rawTier}`
    });
    const cleanEval = policy.evaluate({ toolName, args: {}, tainted: false });
    const taintedEval = policy.evaluate({ toolName, args: {}, tainted: true });
    res.json({
      ok: true,
      toolName,
      baseTier: cleanEval.baseTier,
      taintedTier: taintedEval.effectiveTier,
      blockedWhenTainted: !taintedEval.allowed,
      overridden: policy.hasToolTierOverride(toolName)
    });
  });

  router.put("/api/policy/repos", requireAuth, (req, res) => {
    const rawRepos: unknown[] = Array.isArray(req.body?.repos) ? req.body.repos : [];
    const repoPattern = /^[a-zA-Z0-9_.-]+\/([a-zA-Z0-9_.-]+|\*)$/;
    const cleanedSet = new Set<string>();
    for (const item of rawRepos) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (!repoPattern.test(trimmed)) {
        res.status(400).json({
          error: `Invalid repository format "${trimmed}". Use owner/repo or owner/*.`
        });
        return;
      }
      cleanedSet.add(trimmed);
    }
    const cleaned = Array.from(cleanedSet);
    db.setAppSetting("allowed_github_repos", cleaned);
    policy.setAllowedGithubRepos(cleaned);
    db.appendAudit({
      event: "policy_repos_updated",
      tainted: false,
      outcome: "ok",
      detail: cleaned.length > 0 ? cleaned.join(", ") : "Cleared all allowed repositories"
    });
    res.json({ ok: true, allowedGithubRepos: cleaned });
  });

  router.get("/api/mcp", requireAuth, async (_req, res) => {
    const skillsDir = path.join(rootDir, "skills");
    const skillFiles: Array<{ name: string; content: string }> = [];
    if (fs.existsSync(skillsDir)) {
      for (const entry of fs.readdirSync(skillsDir)) {
        const mdPath = path.join(skillsDir, entry, "SKILL.md");
        if (fs.existsSync(mdPath)) {
          skillFiles.push({
            name: `skills/${entry}/SKILL.md`,
            content: fs.readFileSync(mdPath, "utf8")
          });
        }
      }
    }
    if (fs.existsSync(config.openshell.policyPath)) {
      skillFiles.push({
        name: "config/openshell-policy.yaml",
        content: fs.readFileSync(config.openshell.policyPath, "utf8")
      });
    }

    const [openshell, fx] = await Promise.all([
      getOpenShellRuntimeInfo(config.openshell),
      harness.getRuntimeInfo()
    ]);

    res.json({
      servers: loadMcpConfigs(mcpConfigPath),
      liveServers: liveMcp.listServers(),
      fx,
      openshell,
      tools: getGuardedTools().map((t) => {
        const cleanEval = policy.evaluate({ toolName: t.name, args: {}, tainted: false });
        const taintedEval = policy.evaluate({ toolName: t.name, args: {}, tainted: true });
        return {
          name: t.name,
          description: t.description,
          executionLayer: t.executionLayer,
          idempotent: t.idempotent,
          baseTier: cleanEval.baseTier,
          taintedTier: taintedEval.effectiveTier,
          blockedWhenTainted: !taintedEval.allowed,
          untrustedSource: cleanEval.untrustedSource,
          overridden: policy.hasToolTierOverride(t.name)
        };
      }),
      skills: skillFiles
    });
  });

  router.post("/api/mcp/servers", requireAuth, async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    const prefix = typeof req.body?.prefix === "string" ? req.body.prefix.trim() : "";
    if (!url) {
      res.status(400).json({ error: "HTTPS MCP server URL is required." });
      return;
    }
    try {
      const server = await liveMcp.addAndConnect({ name, url, prefix });
      db.appendAudit({
        event: "live_mcp_connected",
        tainted: false,
        outcome: server.connected ? "ok" : "error",
        detail: `${server.name} (${server.toolCount} tools)`
      });
      res.status(201).json({ server, liveServers: liveMcp.listServers() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to add MCP server." });
    }
  });

  router.delete("/api/mcp/servers/:id", requireAuth, async (req, res) => {
    await liveMcp.removeServer(req.params.id);
    res.json({ ok: true, liveServers: liveMcp.listServers() });
  });

  return router;
}
