import React from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import type { PendingApproval, WorkingTurnState } from "../shared/types";
import { ApprovalCard } from "./ApprovalCard";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./ui";

interface ApprovalDrawerProps {
  open: boolean;
  approvals: PendingApproval[];
  workingTurn: WorkingTurnState | null;
  passkeysCount: number;
  totpEnabled: boolean;
  onClose: () => void;
  onNavigateSecurity: () => void;
}

export function ApprovalDrawer({
  open,
  approvals,
  passkeysCount,
  totpEnabled,
  onClose,
  onNavigateSecurity
}: ApprovalDrawerProps) {
  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      side="right"
    >
      <SheetContent side="right" className="max-w-lg">
        <SheetHeader className="h-14 py-0 justify-center">
          <div className="flex items-center gap-2 pr-8">
            {approvals.length > 0 ? (
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            )}
            <SheetTitle>Approvals</SheetTitle>
            {approvals.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-muted-foreground">
                ({approvals.length})
              </span>
            )}
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {approvals.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center space-y-1.5">
              <ShieldCheck className="w-6 h-6 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <div className="text-sm font-medium text-foreground">All caught up</div>
              <p className="text-xs text-muted-foreground">
                Nothing waiting for your approval.
              </p>
            </div>
          ) : (
            approvals.map((appr) => (
              <ApprovalCard
                key={appr.actionId}
                approval={appr}
                passkeysCount={passkeysCount}
                totpEnabled={totpEnabled}
                onNavigateSecurity={() => {
                  onClose();
                  onNavigateSecurity();
                }}
              />
            ))
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
