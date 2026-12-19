import React, { useEffect, useState } from "react";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Download,
  Fingerprint,
  GitBranch,
  KeyRound,
  Play,
  Plus,
  Trash2,
  X
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { isWebAuthnSupported, runPasskeyRegistration } from "../lib/webauthnClient";
import type {
  AuditEntry,
  AuthStatus,
  PasskeyRecord,
  PolicyEvaluation,
  RiskPolicyConfig
} from "../shared/types";
import {
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  Label,
  Separator,
  Switch,
  toast
} from "./ui";

interface SecurityPolicyViewProps {
  authStatus: AuthStatus;
  onRefreshAuthStatus: () => Promise<void>;
}

type OutcomeFilter = "all" | "ok" | "escalated" | "blocked";

function csvEscape(val: string | number | boolean | null | undefined): string {
  const str = val === null || val === undefined ? "" : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function SecurityPolicyView({
  authStatus,
  onRefreshAuthStatus
}: SecurityPolicyViewProps) {
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyRecord[]>([]);
  const [allowedRepos, setAllowedRepos] = useState<string[]>([]);
  const [newRepo, setNewRepo] = useState("");
  const [savingRepos, setSavingRepos] = useState(false);

  const [auditFilter, setAuditFilter] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>("all");
  const [passkeyLabel, setPasskeyLabel] = useState("My Passkey");

  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpConfirmCode, setTotpConfirmCode] = useState("");
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showTester, setShowTester] = useState(false);
  const [simTool, setSimTool] = useState("gmail.create_draft");
  const [simTainted, setSimTainted] = useState(true);
  const [simRepo, setSimRepo] = useState("owner/personal-ai-bot");
  const [simResult, setSimResult] = useState<PolicyEvaluation | null>(null);

  const loadAll = async () => {
    try {
      const [polData, pkData] = await Promise.all([
        apiFetch<{ policy: RiskPolicyConfig; audit: AuditEntry[] }>("/api/policy"),
        apiFetch<{ passkeys: PasskeyRecord[] }>("/api/auth/passkeys")
      ]);
      setAudit(polData.audit);
      const repos = polData.policy?.allowedGithubRepos ?? [];
      setAllowedRepos(repos);
      if (repos[0]) setSimRepo(repos[0]);
      setPasskeys(pkData.passkeys);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load security settings.");
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const persistRepos = async (nextRepos: string[], successMsg: string) => {
    setSavingRepos(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; allowedGithubRepos: string[] }>(
        "/api/policy/repos",
        {
          method: "PUT",
          body: JSON.stringify({ repos: nextRepos })
        }
      );
      setAllowedRepos(res.allowedGithubRepos);
      toast.success(successMsg);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update repositories.");
    } finally {
      setSavingRepos(false);
    }
  };

  const handleAddRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRepo.trim();
    if (!trimmed || savingRepos) return;
    if (allowedRepos.includes(trimmed)) {
      setNewRepo("");
      return;
    }
    await persistRepos([...allowedRepos, trimmed], `Added ${trimmed}`);
    setNewRepo("");
  };

  const handleRemoveRepo = async (repo: string) => {
    if (savingRepos) return;
    await persistRepos(
      allowedRepos.filter((r) => r !== repo),
      `Removed ${repo}`
    );
  };

  const handleEnrollPasskey = async () => {
    setError(null);
    setStatusMessage(null);
    try {
      const opt = await apiFetch<{ handle: string; options: unknown }>(
        "/api/auth/passkeys/options",
        {
          method: "POST",
          body: JSON.stringify({ label: passkeyLabel })
        }
      );
      const reg = await runPasskeyRegistration(opt.options);
      await apiFetch("/api/auth/passkeys/verify", {
        method: "POST",
        body: JSON.stringify({ handle: opt.handle, response: reg })
      });
      setStatusMessage(`Added "${passkeyLabel}".`);
      await Promise.all([loadAll(), onRefreshAuthStatus()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey setup unavailable in this view.");
    }
  };

  const handleRevokePasskey = async (id: string, label: string) => {
    setError(null);
    setStatusMessage(null);
    try {
      await apiFetch(`/api/auth/passkeys/${encodeURIComponent(id)}`, {
        method: "DELETE"
      });
      setConfirmRevokeId(null);
      setStatusMessage(`Removed "${label}".`);
      await Promise.all([loadAll(), onRefreshAuthStatus()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove passkey.");
    }
  };

  const handleBeginTotp = async () => {
    setError(null);
    setStatusMessage(null);
    try {
      const setup = await apiFetch<{ secret: string; otpauthUrl: string }>(
        "/api/auth/totp/setup",
        { method: "POST" }
      );
      setTotpSetup(setup);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start authenticator setup.");
    }
  };

  const handleConfirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/api/auth/totp/confirm", {
        method: "POST",
        body: JSON.stringify({ code: totpConfirmCode })
      });
      setTotpSetup(null);
      setTotpConfirmCode("");
      setStatusMessage("Authenticator app enabled.");
      await Promise.all([loadAll(), onRefreshAuthStatus()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code.");
    }
  };

  const handleTestPush = async () => {
    setError(null);
    setStatusMessage(null);
    try {
      if ("Notification" in window && Notification.permission === "default") {
        await Notification.requestPermission();
      }
      await apiFetch("/api/push/test", { method: "POST" });
      setStatusMessage("Test notification sent.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send notification.");
    }
  };

  const handleSimulatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const args = simTool.startsWith("github.") ? { repo: simRepo } : { sample: true };
      const res = await apiFetch<{ evaluation: PolicyEvaluation }>("/api/policy/simulate", {
        method: "POST",
        body: JSON.stringify({ toolName: simTool, tainted: simTainted, args })
      });
      setSimResult(res.evaluation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check failed.");
    }
  };

  const filteredAudit = audit.filter((row) => {
    if (outcomeFilter === "ok" && row.outcome !== "ok") return false;
    if (outcomeFilter === "escalated" && row.outcome !== "escalated") return false;
    if (
      outcomeFilter === "blocked" &&
      row.outcome !== "denied" &&
      row.outcome !== "error" &&
      row.outcome !== "aborted"
    ) {
      return false;
    }

    const q = auditFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      row.event.toLowerCase().includes(q) ||
      (row.tool ?? "").toLowerCase().includes(q) ||
      (row.detail ?? "").toLowerCase().includes(q)
    );
  });

  const handleExportAuditCsv = () => {
    const header = ["Timestamp", "Event", "Action", "Tier", "Tainted", "Outcome", "Detail"];
    const rows = filteredAudit.map((row) =>
      [
        row.timestamp,
        row.event,
        row.tool ?? "",
        row.tier ?? "",
        row.tainted ? "yes" : "no",
        row.outcome,
        row.detail ?? ""
      ]
        .map(csvEscape)
        .join(",")
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `security-activity-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredAudit.length} log entries`);
  };

  return (
    <div className="max-w-4xl mx-auto w-full px-5 sm:px-6 py-7 space-y-8">
      <h1 className="text-xl font-bold tracking-tight text-foreground">
        Security
      </h1>

      {statusMessage && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50/50 dark:bg-red-950/20 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Passkeys & Authenticator */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Passkeys</h2>
            <span className="text-xs text-muted-foreground">{passkeys.length} added</span>
          </div>

          <div className="flex items-center gap-2">
            <Input
              type="text"
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              placeholder="Device name"
              className="flex-1 text-xs"
            />
            <Button
              size="default"
              disabled={!isWebAuthnSupported()}
              onClick={() => void handleEnrollPasskey()}
              className="shrink-0"
            >
              <Fingerprint className="w-3.5 h-3.5" />
              Add
            </Button>
          </div>

          {passkeys.length > 0 && (
            <div className="divide-y divide-border border-t border-border pt-2">
              {passkeys.map((pk) => (
                <div key={pk.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground truncate">
                    {pk.label}
                  </span>
                  {confirmRevokeId === pk.id ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => void handleRevokePasskey(pk.id, pk.label)}
                        className="h-7 px-2 text-[11px]"
                      >
                        Remove
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmRevokeId(null)}
                        className="h-7 px-2 text-[11px]"
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmRevokeId(pk.id)}
                      className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Authenticator App
              </h2>
              <span className="text-xs text-muted-foreground">
                {authStatus.totpEnabled ? "On" : "Off"}
              </span>
            </div>

            {!totpSetup ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleBeginTotp()}
              >
                <KeyRound className="w-3.5 h-3.5" />
                {authStatus.totpEnabled ? "Reset secret" : "Set up authenticator"}
              </Button>
            ) : (
              <form onSubmit={handleConfirmTotp} className="space-y-2.5 pt-1">
                <div className="p-3 rounded-lg bg-muted/50 border border-border text-xs font-mono break-all">
                  <div className="text-muted-foreground font-sans mb-1">
                    Add this key to your authenticator app:
                  </div>
                  <div className="text-foreground font-semibold">{totpSetup.secret}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpConfirmCode}
                    onChange={(e) => setTotpConfirmCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="6-digit code"
                    className="flex-1 text-xs font-mono tabular-nums"
                    required
                  />
                  <Button type="submit" size="default" className="shrink-0">
                    Verify
                  </Button>
                </div>
              </form>
            )}
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-foreground">
              Notifications
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleTestPush()}
            >
              <Bell className="w-3.5 h-3.5" />
              Send test alert
            </Button>
          </div>
        </Card>
      </section>

      {/* Allowed GitHub Repositories Scope */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <GitBranch className="w-4 h-4 text-muted-foreground" />
              Allowed GitHub Repositories
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Restrict GitHub tools to specific repositories (supports <span className="font-mono">owner/repo</span> or <span className="font-mono">owner/*</span>).
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {allowedRepos.length} allowed
          </span>
        </div>

        <form onSubmit={handleAddRepo} className="flex flex-wrap items-center gap-2">
          <Input
            type="text"
            value={newRepo}
            onChange={(e) => setNewRepo(e.target.value)}
            placeholder="owner/repository or org/*"
            className="flex-1 min-w-[220px] h-8 text-xs font-mono"
          />
          <Button
            type="submit"
            size="sm"
            disabled={savingRepos || !newRepo.trim()}
          >
            <Plus className="w-3.5 h-3.5" />
            Add repo
          </Button>
        </form>

        {allowedRepos.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No GitHub repositories allowed. Add at least one repository to allow GitHub actions.
          </p>
        ) : (
          <div className="divide-y divide-border border-t border-border pt-1">
            {allowedRepos.map((repo) => (
              <div
                key={repo}
                className="py-2 flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-mono text-foreground">{repo}</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={savingRepos}
                  onClick={() => void handleRemoveRepo(repo)}
                  aria-label={`Remove ${repo}`}
                  title={`Remove ${repo}`}
                  className="h-7 w-7 text-muted-foreground hover:text-destructive"
                >
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Collapsible Permission Tester */}
      <Card className="overflow-hidden">
        <Collapsible open={showTester} onOpenChange={setShowTester}>
          <CollapsibleTrigger className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-semibold text-foreground hover:bg-muted/30 transition-colors cursor-pointer">
            <span>Permission checker</span>
            {showTester ? (
              <ChevronDown className="w-4 h-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            )}
          </CollapsibleTrigger>

          <CollapsibleContent>
            <div className="px-5 pb-5 pt-3 border-t border-border space-y-3">
              <form onSubmit={handleSimulatePolicy} className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                <select
                  aria-label="Action"
                  value={simTool}
                  onChange={(e) => setSimTool(e.target.value)}
                  className="h-9 px-3 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="gmail.create_draft">Save email draft</option>
                  <option value="gmail.send_email">Send email</option>
                  <option value="github.create_branch">Create branch</option>
                  <option value="github.merge_pull_request">Merge pull request</option>
                  <option value="shell.exec">Run shell command</option>
                  <option value="computer.click">Click on screen</option>
                </select>

                <Input
                  type="text"
                  value={simRepo}
                  onChange={(e) => setSimRepo(e.target.value)}
                  placeholder="Repository"
                  className="text-xs font-mono"
                />

                <div className="flex items-center justify-between gap-2 px-3 h-9 rounded-lg border border-input bg-background">
                  <Label htmlFor="sim-tainted" className="text-xs font-normal cursor-pointer">
                    After external read
                  </Label>
                  <Switch
                    id="sim-tainted"
                    checked={simTainted}
                    onCheckedChange={setSimTainted}
                  />
                </div>

                <Button type="submit" size="default">
                  <Play className="w-3.5 h-3.5" />
                  Check
                </Button>
              </form>

              {simResult && (
                <div className="rounded-lg bg-muted/50 border border-border p-3 text-xs space-y-1">
                  <div className="font-medium text-foreground">
                    {simResult.allowed
                      ? simResult.effectiveTier === 0
                        ? "Runs automatically"
                        : simResult.effectiveTier === 1
                          ? "Requires tap to approve"
                          : "Requires Passkey or 6-digit code"
                      : "Blocked"}
                  </div>
                  {simResult.blockedReason && (
                    <div className="text-destructive">{simResult.blockedReason}</div>
                  )}
                </div>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Card>

      {/* Activity Log */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">
            Activity Log
            <span className="ml-2 text-xs font-normal font-mono tabular-nums text-muted-foreground">
              {filteredAudit.length}
            </span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
              placeholder="Filter…"
              className="w-44 h-8 text-xs"
            />
            <select
              aria-label="Filter by outcome"
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value as OutcomeFilter)}
              className="h-8 px-2.5 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="all">All outcomes</option>
              <option value="ok">OK</option>
              <option value="escalated">Escalated</option>
              <option value="blocked">Denied / Error</option>
            </select>
            <Button
              variant="outline"
              size="sm"
              disabled={filteredAudit.length === 0}
              onClick={handleExportAuditCsv}
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </Button>
          </div>
        </div>

        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-3 px-4 font-medium">Time</th>
                <th className="py-3 px-4 font-medium">Event</th>
                <th className="py-3 px-4 font-medium">Action</th>
                <th className="py-3 px-4 font-medium">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredAudit.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-5 px-4 text-muted-foreground">
                    No activity recorded.
                  </td>
                </tr>
              ) : (
                filteredAudit.slice(0, 60).map((row) => (
                  <tr key={row.id ?? `${row.timestamp}-${row.event}`}>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                      {new Date(row.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 px-4 text-foreground whitespace-nowrap">
                      {row.event.replace(/_/g, " ")}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-muted-foreground whitespace-nowrap">
                      {row.tool ?? "—"}
                    </td>
                    <td
                      className={`py-2.5 px-4 whitespace-nowrap ${
                        row.outcome === "ok"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : row.outcome === "escalated"
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-destructive"
                      }`}
                    >
                      {row.outcome}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </section>
    </div>
  );
}
