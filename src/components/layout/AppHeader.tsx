import { Search, ShieldAlert, Square } from "lucide-react";
import { Button, SquarePaddingRightIcon } from "../ui";
import type { NavKey } from "./navigation";

interface AppHeaderProps {
  title: string;
  activeNav: NavKey;
  hostStatus: "online" | "reconnecting";
  approvalsCount: number;
  inspectorOpen: boolean;
  turnActive: boolean;
  onOpenPalette: () => void;
  onOpenApprovals: () => void;
  onToggleInspector: () => void;
  onAbort: () => void;
}

export function AppHeader({
  title,
  activeNav,
  hostStatus,
  approvalsCount,
  inspectorOpen,
  turnActive,
  onOpenPalette,
  onOpenApprovals,
  onToggleInspector,
  onAbort
}: AppHeaderProps) {
  return (
    <>
      <header className="h-14 px-4 sm:px-5 flex items-center justify-between gap-3 border-b border-border bg-card shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              hostStatus === "online" ? "bg-emerald-500" : "bg-amber-500"
            }`}
            title={hostStatus === "online" ? "Connected" : "Reconnecting"}
          />
          <span className="text-sm font-semibold text-foreground truncate">{title}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenPalette}
            aria-label="Search commands"
            className="text-muted-foreground"
          >
            <Search className="w-3.5 h-3.5" />
            <kbd className="hidden md:inline font-mono text-[10px] text-muted-foreground">⌘K</kbd>
          </Button>

          {approvalsCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenApprovals}
              className="border-amber-400 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-950/50"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{approvalsCount}</span>
            </Button>
          )}

          <Button
            variant={inspectorOpen ? "default" : "outline"}
            size="sm"
            onClick={onToggleInspector}
            aria-label={inspectorOpen ? "Collapse activity" : "Open activity"}
            title={inspectorOpen ? "Collapse activity" : "Open activity"}
            className="hidden lg:inline-flex"
          >
            <SquarePaddingRightIcon className="w-4 h-4" />
            <span>Activity</span>
          </Button>

          {turnActive && (
            <Button variant="destructive" size="sm" onClick={onAbort}>
              <Square className="w-3 h-3 fill-current" />
              Stop All
            </Button>
          )}
        </div>
      </header>

      {/* Pinned Mobile Approval Banner */}
      {approvalsCount > 0 && activeNav !== "approvals" && (
        <button
          type="button"
          onClick={onOpenApprovals}
          className="lg:hidden px-4 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-300 dark:border-amber-900 flex items-center justify-between gap-3 text-left shrink-0 cursor-pointer animate-fade-in"
        >
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="font-semibold text-amber-900 dark:text-amber-100 truncate">
              {approvalsCount} approval{approvalsCount === 1 ? "" : "s"} waiting
            </span>
          </div>
          <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap shrink-0">
            Review
          </span>
        </button>
      )}
    </>
  );
}
