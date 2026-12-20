import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import {
  PolicyEngine,
  hashCanonicalArgs,
  stableStringify
} from "../src/server/security/policyEngine.ts";

const POLICY_PATH = path.resolve(process.cwd(), "config/risk-policy.json");
const WORKSPACE_DIR = path.resolve(process.cwd(), "workspace");

describe("stableStringify & hashCanonicalArgs", () => {
  it("produces identical canonical JSON regardless of key order", () => {
    const a = stableStringify({ b: 2, a: { z: true, y: [1, 2] } });
    const b = stableStringify({ a: { y: [1, 2], z: true }, b: 2 });
    assert.equal(a, b);
    assert.equal(hashCanonicalArgs(a), hashCanonicalArgs(b));
  });

  it("produces different hashes for different arguments", () => {
    const a = hashCanonicalArgs(stableStringify({ to: "alice@example.com" }));
    const b = hashCanonicalArgs(stableStringify({ to: "mallory@example.com" }));
    assert.notEqual(a, b);
  });
});

describe("PolicyEngine", () => {
  const createEngine = () =>
    new PolicyEngine(POLICY_PATH, ["owner/personal-ai-bot", "owner/fx-workspace"], WORKSPACE_DIR);

  it("fails closed to Tier 2 non-idempotent for unknown tools", () => {
    const engine = createEngine();
    const res = engine.evaluate({
      toolName: "custom.unknown_action",
      args: { x: 1 },
      tainted: false
    });
    assert.equal(res.allowed, true);
    assert.equal(res.baseTier, 2);
    assert.equal(res.effectiveTier, 2);
    assert.equal(res.idempotent, false);
    assert.equal(res.matchedRule, "default-fail-closed");
  });

  it("classifies Tier 0 reads and untrusted sources", () => {
    const engine = createEngine();
    const res = engine.evaluate({
      toolName: "gmail.get_message",
      args: { id: "msg_1" },
      tainted: false
    });
    assert.equal(res.allowed, true);
    assert.equal(res.baseTier, 0);
    assert.equal(res.effectiveTier, 0);
    assert.equal(res.idempotent, true);
    assert.equal(res.untrustedSource, true);
  });

  it("escalates Tier 1 writes to Tier 2 when turn is tainted", () => {
    const engine = createEngine();
    const clean = engine.evaluate({
      toolName: "gmail.create_draft",
      args: { to: "a@b.com", subject: "hi" },
      tainted: false
    });
    assert.equal(clean.effectiveTier, 1);
    assert.equal(clean.escalatedByTaint, false);

    const tainted = engine.evaluate({
      toolName: "gmail.create_draft",
      args: { to: "a@b.com", subject: "hi" },
      tainted: true
    });
    assert.equal(tainted.allowed, true);
    assert.equal(tainted.baseTier, 1);
    assert.equal(tainted.effectiveTier, 2);
    assert.equal(tainted.escalatedByTaint, true);
  });

  it("blocks shell.* and delete_* tools during tainted turns", () => {
    const engine = createEngine();
    const shell = engine.evaluate({
      toolName: "shell.exec",
      args: { command: "ls" },
      tainted: true
    });
    assert.equal(shell.allowed, false);
    assert.equal(shell.escalatedByTaint, true);

    const del = engine.evaluate({
      toolName: "gmail.delete_message",
      args: { id: "123" },
      tainted: true
    });
    assert.equal(del.allowed, false);
    assert.equal(del.escalatedByTaint, true);
  });

  it("enforces allowedGithubRepos scope", () => {
    const engine = createEngine();
    const allowed = engine.evaluate({
      toolName: "github.list_issues",
      args: { repo: "owner/personal-ai-bot" },
      tainted: false
    });
    assert.equal(allowed.allowed, true);

    const denied = engine.evaluate({
      toolName: "github.list_issues",
      args: { repo: "evil/exfil-repo" },
      tainted: false
    });
    assert.equal(denied.allowed, false);
    assert.match(denied.blockedReason ?? "", /outside allowedGithubRepos/);
  });

  it("blocks workspace path traversal escaping workspaceDir", () => {
    const engine = createEngine();
    const ok = engine.evaluate({
      toolName: "fs.read_file",
      args: { path: "notes/todo.md" },
      tainted: false
    });
    assert.equal(ok.allowed, true);

    const escape = engine.evaluate({
      toolName: "fs.read_file",
      args: { path: "../../etc/passwd" },
      tainted: false
    });
    assert.equal(escape.allowed, false);
    assert.match(escape.blockedReason ?? "", /escapes confined workspace/);

    const shellRelativeEscape = engine.evaluate({
      toolName: "shell.exec",
      args: { command: "cat", relativePath: "../../etc/passwd" },
      tainted: false
    });
    assert.equal(shellRelativeEscape.allowed, false);
    assert.match(shellRelativeEscape.blockedReason ?? "", /escapes confined workspace/);

    const workspaceSubDirEscape = engine.evaluate({
      toolName: "workspace.list_files",
      args: { subDir: "../secrets" },
      tainted: false
    });
    assert.equal(workspaceSubDirEscape.allowed, false);
    assert.match(workspaceSubDirEscape.blockedReason ?? "", /escapes confined workspace/);
  });

  it("applies user tier overrides and restores defaults when cleared", () => {
    const engine = createEngine();
    engine.setToolTierOverride("gmail.create_draft", 2);
    assert.equal(engine.hasToolTierOverride("gmail.create_draft"), true);
    const overridden = engine.evaluate({
      toolName: "gmail.create_draft",
      args: {},
      tainted: false
    });
    assert.equal(overridden.baseTier, 2);
    assert.equal(overridden.matchedRule, "override:gmail.create_draft");

    engine.setToolTierOverride("gmail.create_draft", null);
    assert.equal(engine.hasToolTierOverride("gmail.create_draft"), false);
    const restored = engine.evaluate({
      toolName: "gmail.create_draft",
      args: {},
      tainted: false
    });
    assert.equal(restored.baseTier, 1);
  });

  it("detects sensitive screen context patterns", () => {
    const engine = createEngine();
    assert.equal(engine.detectSensitiveContext("Open 1Password vault"), "password");
    assert.equal(engine.detectSensitiveContext("Unlock Bitwarden"), "bitwarden");
    assert.equal(engine.detectSensitiveContext("Regular README file"), null);
  });
});
