import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Edit3,
  Fingerprint,
  KeyRound,
  Lock,
  ShieldAlert,
  X
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { isWebAuthnSupported, runPasskeyAssertion } from "../lib/webauthnClient";
import type { PendingApproval } from "../shared/types";
import {
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  Label,
  Textarea
} from "./ui";

interface ApprovalCardProps {
  approval: PendingApproval;
  passkeysCount: number;
  totpEnabled: boolean;
  highlighted?: boolean;
  outlierNote?: string | null;
  onNavigateSecurity: () => void;
}

const ACTION_TITLES: Record<string, string> = {
  "gmail.create_draft": "Save email draft",
  "gmail.send_email": "Send email",
  "calendar.create_event": "Create calendar event",
  "workspace.write_file": "Save file",
  "workspace.delete_file": "Delete file",
  "github.create_branch": "Create branch",
  "github.merge_pull_request": "Merge pull request",
  "shell.exec": "Run shell command",
  "computer.click": "Click on screen"
};

function friendlyActionTitle(tool: string): string {
  return (
    ACTION_TITLES[tool] ??
    tool
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function summarizeArgs(args: Record<string, unknown>): Array<{ label: string; value: string }> {
  const pairs: Array<{ label: string; value: string }> = [];
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === null || v === "") continue;
    const label = k
      .replace(/([A-Z])/g, " $1")
      .replace(/_/g, " ")
      .replace(/^\w/, (c) => c.toUpperCase());
    const value = typeof v === "string" ? v : JSON.stringify(v);
    pairs.push({ label, value });
  }
  return pairs;
}

export function ApprovalCard({
  approval,
  passkeysCount,
  totpEnabled,
  highlighted = false,
  outlierNote = null,
  onNavigateSecurity
}: ApprovalCardProps) {
  const isTier2 = approval.effectiveTier === 2;
  const [totpCode, setTotpCode] = useState("");
  const [showTotpInput, setShowTotpInput] = useState(passkeysCount === 0 || !isWebAuthnSupported());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.ceil((approval.expiresAt - Date.now()) / 1000))
  );

  const [draftArgs, setDraftArgs] = useState<Record<string, unknown>>(() => ({
    ...approval.args
  }));

  useEffect(() => {
    setDraftArgs({ ...approval.args });
  }, [approval.actionId, approval.args]);

  useEffect(() => {
    const interval = setInterval(() => {
      setSecondsLeft(Math.max(0, Math.ceil((approval.expiresAt - Date.now()) / 1000)));
    }, 1000);
    return () => clearInterval(interval);
  }, [approval.expiresAt]);

  const handleDecide = async (approved: boolean) => {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/approvals/${approval.actionId}/decide`, {
        method: "POST",
        body: JSON.stringify({
          approved,
          editedArgs: approved && !isTier2 ? draftArgs : undefined
        })
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit decision.");
    } finally {
      setBusy(false);
    }
  };

  const handleWebAuthnStepUp = async () => {
    setError(null);
    setBusy(true);
    try {
      const { options } = await apiFetch<{ options: unknown }>(
        `/api/approvals/${approval.actionId}/webauthn/options`,
        { method: "POST" }
      );
      const assertion = await runPasskeyAssertion(options);
      await apiFetch(`/api/approvals/${approval.actionId}/webauthn/verify`, {
        method: "POST",
        body: JSON.stringify({ response: assertion })
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey verification failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleTotpStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/approvals/${approval.actionId}/totp`, {
        method: "POST",
        body: JSON.stringify({ code: totpCode })
      });
      setTotpCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code.");
    } finally {
      setBusy(false);
    }
  };

  const isGmailDraft = !isTier2 && approval.tool === "gmail.create_draft";
  const isCalendarCreate = !isTier2 && approval.tool === "calendar.create_event";
  const isWorkspaceWrite = !isTier2 && approval.tool === "workspace.write_file";
  const isBranchCreate = !isTier2 && approval.tool === "github.create_branch";
  const hasInlineEditor = isGmailDraft || isCalendarCreate || isWorkspaceWrite || isBranchCreate;
  const summaryRows = summarizeArgs(approval.args);

  const updateField = (key: string, value: string) => {
    setDraftArgs((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <Card
      id={`approval-${approval.actionId}`}
      className={`p-5 transition-colors animate-message-in ${
        highlighted ? "ring-2 ring-ring" : ""
      } ${
        isTier2
          ? "border-red-300 dark:border-red-900/80"
          : "border-amber-300 dark:border-amber-900/80"
      }`}
    >
      <Collapsible open={showDetails} onOpenChange={setShowDetails}>
        {/* Clean Header */}
        <div className="flex items-start justify-between gap-3 mb-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            {isTier2 ? (
              <Lock className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            ) : (
              <Edit3 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-foreground truncate">
                {friendlyActionTitle(approval.tool)}
              </h3>
              <p className="text-xs text-muted-foreground">
                {isTier2 ? "Verification required" : "Review and confirm"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              {secondsLeft > 0 ? formatCountdown(secondsLeft) : "Expired"}
            </span>
            <CollapsibleTrigger className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap">
              <ChevronRight
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  showDetails ? "rotate-90" : ""
                }`}
              />
              Details
            </CollapsibleTrigger>
          </div>
        </div>

        {/* Plain Taint Warning */}
        {(approval.tainted || approval.escalatedByTaint) && (
          <div className="mb-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              External content was read in this conversation. Double-check details before approving.
            </span>
          </div>
        )}

        {/* Batch Outlier Notice */}
        {outlierNote && (
          <div className="mb-3 rounded-lg border border-red-300 dark:border-red-900/80 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>{outlierNote}</span>
          </div>
        )}

        {/* Editable Preview OR Clean Summary List */}
        {hasInlineEditor ? (
          <div className="rounded-lg bg-muted/60 border border-border p-3.5 mb-4 space-y-2.5 text-xs">
            {isGmailDraft && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-muted-foreground">To</Label>
                    <Input
                      value={String(draftArgs.to ?? "")}
                      onValueChange={(val) => updateField("to", val)}
                      className="h-8 text-xs bg-card"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-muted-foreground">Subject</Label>
                    <Input
                      value={String(draftArgs.subject ?? "")}
                      onValueChange={(val) => updateField("subject", val)}
                      className="h-8 text-xs bg-card"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-muted-foreground">Message</Label>
                  <Textarea
                    rows={4}
                    value={String(draftArgs.body ?? "")}
                    onValueChange={(val) => updateField("body", val)}
                    className="text-xs bg-card leading-relaxed"
                  />
                </div>
              </>
            )}

            {isCalendarCreate && (
              <>
                <div className="space-y-1">
                  <Label className="text-muted-foreground">Event</Label>
                  <Input
                    value={String(draftArgs.summary ?? "")}
                    onValueChange={(val) => updateField("summary", val)}
                    className="h-8 text-xs bg-card"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-muted-foreground">Start</Label>
                    <Input
                      value={String(draftArgs.start ?? "")}
                      onValueChange={(val) => updateField("start", val)}
                      className="h-8 text-xs font-mono bg-card"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-muted-foreground">End</Label>
                    <Input
                      value={String(draftArgs.end ?? "")}
                      onValueChange={(val) => updateField("end", val)}
                      className="h-8 text-xs font-mono bg-card"
                    />
                  </div>
                </div>
              </>
            )}

            {isWorkspaceWrite && (
              <>
                <div className="space-y-1">
                  <Label className="text-muted-foreground">File</Label>
                  <Input
                    value={String(draftArgs.path ?? "")}
                    onValueChange={(val) => updateField("path", val)}
                    className="h-8 text-xs font-mono bg-card"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-muted-foreground">Content</Label>
                  <Textarea
                    rows={5}
                    value={String(draftArgs.content ?? "")}
                    onValueChange={(val) => updateField("content", val)}
                    className="text-xs font-mono bg-card"
                  />
                </div>
              </>
            )}

            {isBranchCreate && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label className="text-muted-foreground">Repository</Label>
                  <Input
                    value={String(draftArgs.repo ?? "")}
                    onValueChange={(val) => updateField("repo", val)}
                    className="h-8 text-xs font-mono bg-card"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-muted-foreground">Branch</Label>
                  <Input
                    value={String(draftArgs.branch ?? "")}
                    onValueChange={(val) => updateField("branch", val)}
                    className="h-8 text-xs font-mono bg-card"
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          summaryRows.length > 0 && (
            <div className="rounded-lg bg-muted/60 border border-border p-3.5 mb-4 space-y-2 text-xs">
              {summaryRows.map((row) => (
                <div key={row.label} className="grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-3">
                  <span className="sm:col-span-3 text-muted-foreground font-medium">
                    {row.label}
                  </span>
                  <span className="sm:col-span-9 text-foreground break-words whitespace-pre-wrap">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          )
        )}

        {/* Collapsible Technical Details Disclosure */}
        <CollapsibleContent>
          <div className="rounded-lg bg-muted/60 border border-border p-3 mb-4 space-y-2 text-[11px] font-mono text-muted-foreground">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Tool: {approval.tool}</span>
              <span>
                Tier {approval.effectiveTier} · Hash {approval.challengeHex.slice(0, 12)}
              </span>
            </div>
            <pre className="text-foreground overflow-x-auto whitespace-pre-wrap break-words max-h-48 overflow-y-auto pt-1 border-t border-border">
              {JSON.stringify(approval.args, null, 2)}
            </pre>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {error && (
        <p className="text-xs text-destructive mb-3" role="alert">
          {error}
        </p>
      )}

      {!isTier2 ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            size="sm"
            disabled={busy || secondsLeft === 0}
            onClick={() => void handleDecide(true)}
          >
            <Check className="w-3.5 h-3.5" />
            Approve
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void handleDecide(false)}
          >
            <X className="w-3.5 h-3.5" />
            Reject
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {passkeysCount === 0 && !totpEnabled && (
            <div className="text-xs text-amber-700 dark:text-amber-400 flex flex-wrap items-center justify-between gap-2">
              <span>Add a Passkey or authenticator app in Settings to approve this.</span>
              <Button
                variant="link"
                size="sm"
                onClick={onNavigateSecurity}
                className="h-auto p-0 text-xs text-amber-700 dark:text-amber-400"
              >
                Open Settings
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            {passkeysCount > 0 && isWebAuthnSupported() && (
              <Button
                size="sm"
                disabled={busy || secondsLeft === 0}
                onClick={() => void handleWebAuthnStepUp()}
              >
                <Fingerprint className="w-3.5 h-3.5" />
                Verify with Passkey
              </Button>
            )}

            {passkeysCount > 0 && isWebAuthnSupported() && !showTotpInput && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowTotpInput(true)}
              >
                <KeyRound className="w-3.5 h-3.5" />
                Use 6-digit code
              </Button>
            )}

            {showTotpInput && (
              <form onSubmit={handleTotpStepUp} className="flex items-center gap-2">
                <div className="relative">
                  <KeyRound className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onValueChange={(val) => setTotpCode(val.replace(/\D/g, ""))}
                    placeholder="6-digit code"
                    className="w-32 h-8 pl-8 pr-2.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={busy || totpCode.length !== 6 || secondsLeft === 0}
                >
                  Verify
                </Button>
              </form>
            )}

            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleDecide(false)}
            >
              <X className="w-3.5 h-3.5" />
              Reject
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
