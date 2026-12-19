import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  Database,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Moon,
  Search,
  Settings,
  ShieldAlert,
  Square,
  Sun
} from "lucide-react";
import { ActivityView, type ActivityTab } from "./components/ActivityView";
import { AgentConsoleView, type TranscriptItem } from "./components/AgentConsoleView";
import { ApprovalDrawer } from "./components/ApprovalDrawer";
import { ApprovalsQueueView } from "./components/ApprovalsQueueView";
import { AuthGate } from "./components/AuthGate";
import { CommandPalette, type CommandPaletteAction } from "./components/CommandPalette";
import {
  InspectorPane,
  type ScreenPeekState,
  type StepTraceEntry
} from "./components/InspectorPane";
import { MemoryView } from "./components/MemoryView";
import { SettingsHubView, type SettingsTab } from "./components/SettingsHubView";
import { TodayView } from "./components/TodayView";
import {
  Button,
  SquarePaddingLeftIcon,
  SquarePaddingRightIcon,
  Toaster,
  toast
} from "./components/ui";
import { apiFetch, setSessionToken } from "./lib/api";
import {
  initGoogleWorkspaceAuth,
  signInGoogleWorkspace,
  signOutGoogleWorkspace,
  type WorkspaceUserSummary
} from "./lib/googleWorkspace";
import type {
  AuthStatus,
  ChatSession,
  PendingApproval,
  PromptDocumentAttachment,
  PromptImageAttachment,
  StoredTranscriptItem,
  TokenUsageSummary,
  WorkflowItem,
  WorkingTurnState,
  WorkspaceFileEntry
} from "./shared/types";

type NavKey = "today" | "chat" | "approvals" | "activity" | "memory" | "settings";

const DESKTOP_NAV_ITEMS: Array<{
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: "today", label: "Today", icon: LayoutDashboard },
  { key: "chat", label: "Chat", icon: MessageSquare },
  { key: "approvals", label: "Approvals", icon: ShieldAlert },
  { key: "activity", label: "Workflows", icon: CalendarClock },
  { key: "memory", label: "Memory", icon: Database }
];

const MOBILE_TAB_ITEMS: Array<{
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: "today", label: "Today", icon: LayoutDashboard },
  { key: "chat", label: "Chat", icon: MessageSquare },
  { key: "approvals", label: "Queue", icon: ShieldAlert },
  { key: "activity", label: "Workflows", icon: CalendarClock },
  { key: "settings", label: "Settings", icon: Settings }
];

const DARK_MODE_STORAGE_KEY = "pab_dark_mode";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "pab_sidebar_collapsed";
const DEFAULT_MODEL_STORAGE_KEY = "pab_default_model";
const DEFAULT_EFFORT_STORAGE_KEY = "pab_default_effort";
const ACTIVITY_PANEL_MODE_STORAGE_KEY = "pab_activity_panel_mode";

export type ActivityPanelMode = "auto" | "keep" | "manual";

function readInitialDarkMode(): boolean {
  try {
    const stored = window.localStorage.getItem(DARK_MODE_STORAGE_KEY);
    if (stored === "true") return true;
    if (stored === "false") return false;
  } catch {
    // ignore storage errors
  }
  return false;
}

function readInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function readInitialDefaultModel(): string {
  try {
    return window.localStorage.getItem(DEFAULT_MODEL_STORAGE_KEY) || "gemini-helium";
  } catch {
    return "gemini-helium";
  }
}

function readInitialDefaultEffort(): string {
  try {
    return window.localStorage.getItem(DEFAULT_EFFORT_STORAGE_KEY) || "default";
  } catch {
    return "default";
  }
}

function readInitialActivityPanelMode(): ActivityPanelMode {
  try {
    const stored = window.localStorage.getItem(ACTIVITY_PANEL_MODE_STORAGE_KEY);
    if (stored === "auto" || stored === "keep" || stored === "manual") return stored;
  } catch {
    // ignore
  }
  return "auto";
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeNav, setActiveNav] = useState<NavKey>("today");
  const [activityTab, setActivityTab] = useState<ActivityTab>("workflows");
  const [initialFilePath, setInitialFilePath] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("security");
  const [darkMode, setDarkMode] = useState<boolean>(readInitialDarkMode);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    readInitialSidebarCollapsed
  );

  // Auto-open right Inspector only while a task runs; hidden by default when idle
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [approvalDrawerOpen, setApprovalDrawerOpen] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [paletteWorkflows, setPaletteWorkflows] = useState<WorkflowItem[]>([]);
  const [paletteFiles, setPaletteFiles] = useState<WorkspaceFileEntry[]>([]);
  const [focusedApprovalId, setFocusedApprovalId] = useState<string | null>(null);

  const [hostStatus, setHostStatus] = useState<"online" | "reconnecting">("reconnecting");

  const [workspaceUser, setWorkspaceUser] = useState<WorkspaceUserSummary | null>(null);
  const [workspaceSigningIn, setWorkspaceSigningIn] = useState(false);
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [defaultModel, setDefaultModel] = useState<string>(readInitialDefaultModel);
  const [defaultEffort, setDefaultEffort] = useState<string>(readInitialDefaultEffort);
  const [selectedModel, setSelectedModel] = useState<string>(readInitialDefaultModel);
  const [selectedEffort, setSelectedEffort] = useState<string>(readInitialDefaultEffort);
  const [activityPanelMode, setActivityPanelMode] = useState<ActivityPanelMode>(
    readInitialActivityPanelMode
  );
  const activityPanelModeRef = useRef<ActivityPanelMode>(activityPanelMode);

  useEffect(() => {
    activityPanelModeRef.current = activityPanelMode;
    try {
      window.localStorage.setItem(ACTIVITY_PANEL_MODE_STORAGE_KEY, activityPanelMode);
    } catch {
      // ignore
    }
  }, [activityPanelMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DEFAULT_MODEL_STORAGE_KEY, defaultModel);
    } catch {
      // ignore
    }
  }, [defaultModel]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DEFAULT_EFFORT_STORAGE_KEY, defaultEffort);
    } catch {
      // ignore
    }
  }, [defaultEffort]);

  const [pendingAttachment, setPendingAttachment] = useState<{
    doc: PromptDocumentAttachment;
    prompt: string;
  } | null>(null);
  const [autoFocusVoice, setAutoFocusVoice] = useState(false);

  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [workingTurn, setWorkingTurn] = useState<WorkingTurnState | null>(null);
  const [turnActive, setTurnActive] = useState(false);
  const [steps, setSteps] = useState<StepTraceEntry[]>([]);
  const [screenPeek, setScreenPeek] = useState<ScreenPeekState | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      window.localStorage.setItem(DARK_MODE_STORAGE_KEY, String(darkMode));
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SIDEBAR_COLLAPSED_STORAGE_KEY,
        String(sidebarCollapsed)
      );
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((collapsed) => !collapsed);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!authStatus?.authenticated) return;
    const params = new URLSearchParams(window.location.search);
    const approvalParam = params.get("approval");
    if (approvalParam) {
      setFocusedApprovalId(approvalParam);
      setActiveNav("approvals");
      params.delete("approval");
      const cleanUrl = params.toString()
        ? `${window.location.pathname}?${params.toString()}`
        : window.location.pathname;
      window.history.replaceState({}, "", cleanUrl);
    }
  }, [authStatus?.authenticated]);

  useEffect(() => {
    return initGoogleWorkspaceAuth(
      (user) => {
        setWorkspaceUser(user);
        setWorkspaceNotice(null);
      },
      () => {
        setWorkspaceUser(null);
      }
    );
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await apiFetch<AuthStatus>("/api/auth/status");
      setAuthStatus(status);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await apiFetch<{ sessions: ChatSession[] }>("/api/sessions");
      setSessions(res.sessions);
    } catch {
      // ignore if unauthenticated
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  useEffect(() => {
    if (!paletteOpen || !authStatus?.authenticated) return;
    let cancelled = false;
    void (async () => {
      const [wfRes, filesRes] = await Promise.allSettled([
        apiFetch<{ workflows: WorkflowItem[] }>("/api/workflows"),
        apiFetch<{ entries: WorkspaceFileEntry[] }>("/api/workspace/files")
      ]);
      if (cancelled) return;
      if (wfRes.status === "fulfilled") {
        setPaletteWorkflows(wfRes.value.workflows ?? []);
      }
      if (filesRes.status === "fulfilled") {
        setPaletteFiles(
          (filesRes.value.entries ?? []).filter((e) => e.kind === "file")
        );
      }
      void refreshSessions();
    })();
    return () => {
      cancelled = true;
    };
  }, [paletteOpen, authStatus?.authenticated, refreshSessions]);

  const pushTranscript = useCallback((item: Omit<TranscriptItem, "id" | "timestamp">) => {
    setTranscript((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: Date.now(),
        ...item
      }
    ]);
  }, []);

  const showToast = useCallback((title: string, body: string, actionId?: string) => {
    toast(title, {
      description: body,
      duration: 6500,
      action: actionId
        ? {
            label: "Review",
            onClick: () => {
              setFocusedApprovalId(actionId);
              setActiveNav("approvals");
            }
          }
        : undefined
    });
  }, []);

  useEffect(() => {
    if (!authStatus?.authenticated) {
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
      setHostStatus("reconnecting");
      return;
    }

    let cancelled = false;

    const connect = async () => {
      try {
        const [pendingData, sessionsData] = await Promise.all([
          apiFetch<{ approvals: PendingApproval[]; workingTurn: WorkingTurnState | null }>(
            "/api/approvals"
          ),
          apiFetch<{ sessions: ChatSession[] }>("/api/sessions")
        ]);
        if (cancelled) return;
        setApprovals(pendingData.approvals);
        setWorkingTurn(pendingData.workingTurn);
        const active = Boolean(pendingData.workingTurn?.active);
        setTurnActive(active);
        if (active && activityPanelModeRef.current !== "manual") {
          setInspectorOpen(true);
        }
        setSessions(sessionsData.sessions);

        const { ticket } = await apiFetch<{ ticket: string }>("/api/events/ticket", {
          method: "POST"
        });
        if (cancelled) return;

        const es = new EventSource(`/api/events?ticket=${encodeURIComponent(ticket)}`);
        eventSourceRef.current = es;

        es.onopen = () => setHostStatus("online");
        es.onerror = () => setHostStatus("reconnecting");
        es.addEventListener("status", () => setHostStatus("online"));

        es.addEventListener("turn_started", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: {
              turnId: string;
              sessionId?: string;
              workflowId?: string;
              tainted: boolean;
              taintSources: string[];
            };
          };
          setTurnActive(true);
          if (activityPanelModeRef.current !== "manual") {
            setInspectorOpen(true);
          }
          setSteps([]);
          if (ev.payload.sessionId) {
            setActiveSessionId(ev.payload.sessionId);
          }
          setWorkingTurn({
            turnId: ev.payload.turnId,
            prompt: "",
            workflowId: ev.payload.workflowId,
            tainted: ev.payload.tainted,
            taintSources: ev.payload.taintSources ?? [],
            toolsCalled: [],
            startedAt: Date.now(),
            active: true
          });
        });

        es.addEventListener("taint_changed", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: { tainted: boolean; taintSources: string[]; sourceTool: string };
          };
          setWorkingTurn((prev) =>
            prev
              ? { ...prev, tainted: ev.payload.tainted, taintSources: ev.payload.taintSources }
              : null
          );
          pushTranscript({
            kind: "taint",
            title: "Extra verification active",
            text: "External content was read in this conversation. Sensitive actions now require verification."
          });
        });

        es.addEventListener("steer_accepted", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as { payload: { text: string } };
          pushTranscript({
            kind: "system",
            title: "Updated",
            text: ev.payload.text
          });
        });

        es.addEventListener("assistant_chunk", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: { text: string; delta?: boolean; segmentId?: string };
          };
          const streamKey = ev.payload.segmentId;
          if (ev.payload.delta && streamKey) {
            setTranscript((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.kind === "assistant" && last.streamKey === streamKey) {
                return [
                  ...prev.slice(0, -1),
                  { ...last, text: last.text + ev.payload.text }
                ];
              }
              return [
                ...prev,
                {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                  timestamp: Date.now(),
                  kind: "assistant",
                  title: "Assistant",
                  text: ev.payload.text,
                  streamKey
                }
              ];
            });
            return;
          }
          pushTranscript({
            kind: "assistant",
            title: "Assistant",
            text: ev.payload.text
          });
        });

        es.addEventListener("tool_start", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: {
              executionId?: string;
              tool: string;
              executionLayer: number;
              args: Record<string, unknown>;
            };
          };
          const stepId =
            ev.payload.executionId ??
            `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          setSteps((prev) => [
            ...prev,
            {
              id: stepId,
              tool: ev.payload.tool,
              executionLayer: ev.payload.executionLayer,
              status: "running",
              startedAt: Date.now(),
              args: ev.payload.args ?? {}
            }
          ]);

          if (ev.payload.tool.startsWith("computer.")) {
            const x = typeof ev.payload.args?.x === "number" ? ev.payload.args.x : undefined;
            const y = typeof ev.payload.args?.y === "number" ? ev.payload.args.y : undefined;
            const label =
              typeof ev.payload.args?.targetLabel === "string"
                ? ev.payload.args.targetLabel
                : "Desktop action";
            setScreenPeek((prev) => ({
              activeWindow: prev?.activeWindow ?? "Desktop",
              resolution: prev?.resolution ?? "1440x900",
              capturedAt: new Date().toISOString(),
              targetLabel: label,
              targetX: x,
              targetY: y,
              sensitivePaused: null
            }));
            setInspectorOpen(true);
          }

          const argsJson = JSON.stringify(ev.payload.args ?? {}, null, 2);
          pushTranscript({
            kind: "tool",
            executionId: stepId,
            toolName: ev.payload.tool,
            toolStatus: "running",
            toolArgs: argsJson,
            title: ev.payload.tool,
            text: argsJson
          });
        });

        es.addEventListener("tool_result", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: {
              executionId?: string;
              tool: string;
              executionLayer: number;
              ok: boolean;
              durationMs?: number;
              result?: unknown;
              error?: string;
            };
          };

          const preview = ev.payload.ok
            ? JSON.stringify(ev.payload.result, null, 2)
            : ev.payload.error ?? "Action blocked.";

          setSteps((prev) => {
            const idx = ev.payload.executionId
              ? prev.findIndex((s) => s.id === ev.payload.executionId)
              : [...prev]
                  .reverse()
                  .findIndex((s) => s.tool === ev.payload.tool && s.status === "running");
            const targetIndex = ev.payload.executionId
              ? idx
              : idx >= 0
                ? prev.length - 1 - idx
                : -1;
            if (targetIndex < 0) return prev;
            const copy = [...prev];
            copy[targetIndex] = {
              ...copy[targetIndex],
              status: ev.payload.ok ? "ok" : "error",
              durationMs:
                ev.payload.durationMs ?? Date.now() - copy[targetIndex].startedAt,
              resultPreview: ev.payload.ok ? preview : undefined,
              error: ev.payload.ok ? undefined : preview
            };
            return copy;
          });

          if (ev.payload.tool.startsWith("computer.") && ev.payload.ok && ev.payload.result) {
            const resObj = ev.payload.result as Record<string, unknown>;
            setScreenPeek((prev) => ({
              activeWindow:
                typeof resObj.activeWindow === "string"
                  ? resObj.activeWindow
                  : prev?.activeWindow ?? "Desktop",
              resolution:
                typeof resObj.resolution === "string"
                  ? resObj.resolution
                  : prev?.resolution ?? "1440x900",
              capturedAt:
                typeof resObj.capturedAt === "string"
                  ? resObj.capturedAt
                  : new Date().toISOString(),
              targetLabel:
                typeof resObj.targetLabel === "string"
                  ? resObj.targetLabel
                  : prev?.targetLabel,
              targetX: typeof resObj.x === "number" ? resObj.x : prev?.targetX,
              targetY: typeof resObj.y === "number" ? resObj.y : prev?.targetY,
              sensitivePaused: null
            }));
          }

          const durationLabel =
            typeof ev.payload.durationMs === "number"
              ? ev.payload.durationMs < 1000
                ? `${ev.payload.durationMs}ms`
                : `${(ev.payload.durationMs / 1000).toFixed(1)}s`
              : undefined;

          setTranscript((prev) => {
            const matchIdx = ev.payload.executionId
              ? prev.findIndex(
                  (t) => t.kind === "tool" && t.executionId === ev.payload.executionId
                )
              : (() => {
                  for (let i = prev.length - 1; i >= 0; i--) {
                    if (
                      prev[i].kind === "tool" &&
                      prev[i].toolName === ev.payload.tool &&
                      prev[i].toolStatus === "running"
                    ) {
                      return i;
                    }
                  }
                  return -1;
                })();

            if (matchIdx >= 0) {
              const copy = [...prev];
              copy[matchIdx] = {
                ...copy[matchIdx],
                toolStatus: ev.payload.ok ? "ok" : "error",
                meta: durationLabel,
                toolResult: preview,
                text: preview
              };
              return copy;
            }

            return [
              ...prev,
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                timestamp: Date.now(),
                kind: "tool",
                executionId: ev.payload.executionId,
                toolName: ev.payload.tool,
                toolStatus: ev.payload.ok ? "ok" : "error",
                toolResult: preview,
                title: ev.payload.tool,
                meta: durationLabel,
                text: preview
              }
            ];
          });
        });

        es.addEventListener("approval_required", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: { approval: PendingApproval };
          };
          const approval = ev.payload.approval;
          setApprovals((prev) => {
            if (prev.some((a) => a.actionId === approval.actionId)) return prev;
            return [approval, ...prev];
          });

          if (approval.tool.startsWith("computer.")) {
            const x = typeof approval.args.x === "number" ? approval.args.x : undefined;
            const y = typeof approval.args.y === "number" ? approval.args.y : undefined;
            const label =
              typeof approval.args.targetLabel === "string"
                ? approval.args.targetLabel
                : "Click target";
            setScreenPeek((prev) => ({
              activeWindow: prev?.activeWindow ?? "Desktop",
              resolution: prev?.resolution ?? "1440x900",
              capturedAt: new Date().toISOString(),
              targetLabel: label,
              targetX: x,
              targetY: y,
              sensitivePaused: null
            }));
            setInspectorOpen(true);
          }
        });

        es.addEventListener("approval_resolved", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: { approval: PendingApproval };
          };
          setApprovals((prev) =>
            prev.filter((a) => a.actionId !== ev.payload.approval.actionId)
          );
          pushTranscript({
            kind: "system",
            title:
              ev.payload.approval.status === "approved"
                ? "Approved"
                : ev.payload.approval.status === "rejected"
                  ? "Rejected"
                  : "Expired",
            text: ev.payload.approval.tool
          });
        });

        es.addEventListener("sensitive_pause", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: { tool: string; matchedPattern: string };
          };
          setScreenPeek((prev) => ({
            activeWindow: prev?.activeWindow ?? "Desktop",
            resolution: prev?.resolution ?? "1440x900",
            capturedAt: new Date().toISOString(),
            targetLabel: prev?.targetLabel,
            targetX: prev?.targetX,
            targetY: prev?.targetY,
            sensitivePaused: {
              tool: ev.payload.tool,
              matchedPattern: ev.payload.matchedPattern
            }
          }));
          setInspectorOpen(true);
          pushTranscript({
            kind: "taint",
            title: "Paused for your input",
            text: "Detected a password or 2FA prompt and paused so you can complete it directly."
          });
        });

        es.addEventListener("push_notification", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: { title: string; body: string; url?: string };
          };
          let actionId: string | undefined;
          if (ev.payload.url && ev.payload.url.includes("approval=")) {
            const parsed = new URL(ev.payload.url, window.location.origin);
            actionId = parsed.searchParams.get("approval") ?? undefined;
          }
          showToast(ev.payload.title, ev.payload.body, actionId);
          if ("Notification" in window && Notification.permission === "granted") {
            new Notification(ev.payload.title, { body: ev.payload.body });
          }
        });

        es.addEventListener("assistant_done", (e) => {
          const ev = JSON.parse((e as MessageEvent).data) as {
            payload: { usage?: TokenUsageSummary | null };
          };
          setTurnActive(false);
          setWorkingTurn((prev) => (prev ? { ...prev, active: false } : null));
          // Auto-hide inspector when idle only in "auto" mode and unless a sensitive pause is showing
          setScreenPeek((prev) => {
            if (!prev?.sensitivePaused && activityPanelModeRef.current === "auto") {
              setInspectorOpen(false);
            }
            return prev;
          });
          if (ev.payload.usage) {
            setTranscript((prev) => {
              for (let i = prev.length - 1; i >= 0; i--) {
                if (prev[i].kind === "assistant") {
                  const copy = [...prev];
                  copy[i] = { ...copy[i], usage: ev.payload.usage };
                  return copy;
                }
              }
              return prev;
            });
          }
          void refreshSessions();
        });

        es.addEventListener("aborted", () => {
          setTurnActive(false);
          if (activityPanelModeRef.current === "auto") {
            setInspectorOpen(false);
          }
          setApprovals([]);
          pushTranscript({
            kind: "error",
            title: "Stopped",
            text: "Active task stopped and pending approvals cancelled."
          });
        });

        es.addEventListener("error", (e) => {
          const me = e as MessageEvent;
          if (me.data) {
            try {
              const ev = JSON.parse(me.data) as { payload: { message: string } };
              setTurnActive(false);
              pushTranscript({
                kind: "error",
                title: "Something went wrong",
                text: ev.payload.message
              });
            } catch {
              // ignore reconnect frames
            }
          }
        });
      } catch {
        setHostStatus("reconnecting");
      }
    };

    void connect();
    return () => {
      cancelled = true;
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
    };
  }, [authStatus?.authenticated, pushTranscript, refreshSessions, showToast]);

  const handleGoogleSignIn = async () => {
    setWorkspaceSigningIn(true);
    setWorkspaceNotice(null);
    try {
      const res = await signInGoogleWorkspace();
      setWorkspaceUser(res.user);
    } catch (err) {
      setWorkspaceNotice(
        err instanceof Error ? err.message : "Google sign-in was cancelled."
      );
    } finally {
      setWorkspaceSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleWorkspace();
    setWorkspaceUser(null);
  };

  const handleSelectSession = useCallback(async (sessionId: string) => {
    setActiveSessionId(sessionId);
    try {
      const data = await apiFetch<{
        session: ChatSession;
        messages: StoredTranscriptItem[];
      }>(`/api/sessions/${sessionId}/messages`);
      setSelectedModel(data.session.model);
      setSelectedEffort(data.session.effort);
      setTranscript(
        data.messages.map((m) => ({
          id: m.id,
          kind: m.kind,
          title: m.title,
          text: m.text,
          meta: m.meta,
          usage: m.usage,
          timestamp: m.timestamp
        }))
      );
    } catch {
      setTranscript([]);
    }
  }, []);

  const handleCreateSession = useCallback(async () => {
    const res = await apiFetch<{ session: ChatSession }>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({
        title: `Chat ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
        model: defaultModel,
        effort: defaultEffort
      })
    });
    setActiveSessionId(res.session.id);
    setSelectedModel(defaultModel);
    setSelectedEffort(defaultEffort);
    setTranscript([]);
    setSteps([]);
    setScreenPeek(null);
    setActiveNav("chat");
    await refreshSessions();
  }, [defaultEffort, defaultModel, refreshSessions]);

  const handleDeleteSession = async (sessionId: string) => {
    await apiFetch(`/api/sessions/${sessionId}`, { method: "DELETE" });
    if (activeSessionId === sessionId) {
      setActiveSessionId(null);
      setTranscript([]);
    }
    await refreshSessions();
  };

  const handleRenameSession = async (sessionId: string, title: string) => {
    await apiFetch<{ session: ChatSession }>(`/api/sessions/${sessionId}`, {
      method: "PATCH",
      body: JSON.stringify({ title })
    });
    await refreshSessions();
  };

  const handleSendPrompt = useCallback(
    async (
      prompt: string,
      options?: {
        workflowId?: string;
        images?: PromptImageAttachment[];
        documents?: PromptDocumentAttachment[];
      }
    ) => {
      setActiveNav("chat");
      const attachmentTags: string[] = [];
      if (options?.images && options.images.length > 0) {
        attachmentTags.push(options.images.map((i) => i.name).join(", "));
      }
      if (options?.documents && options.documents.length > 0) {
        attachmentTags.push(options.documents.map((d) => d.name).join(", "));
      }
      const displayPrompt =
        attachmentTags.length > 0 ? `${prompt}\n\nAttached: ${attachmentTags.join(", ")}` : prompt;
      pushTranscript({ kind: "user", text: displayPrompt });
      try {
        const res = await apiFetch<{ ok: boolean; turnId: string; sessionId: string }>(
          "/api/chat",
          {
            method: "POST",
            body: JSON.stringify({
              prompt,
              sessionId: activeSessionId ?? undefined,
              workflowId: options?.workflowId,
              model: selectedModel,
              effort: selectedEffort,
              images: options?.images,
              documents: options?.documents
            })
          }
        );
        if (res.sessionId) {
          setActiveSessionId(res.sessionId);
        }
        void refreshSessions();
      } catch (err) {
        pushTranscript({
          kind: "error",
          title: "Couldn't send",
          text: err instanceof Error ? err.message : "Please try again."
        });
      }
    },
    [activeSessionId, pushTranscript, refreshSessions, selectedEffort, selectedModel]
  );

  const handleSteerTurn = useCallback(
    async (text: string) => {
      try {
        await apiFetch("/api/chat/steer", {
          method: "POST",
          body: JSON.stringify({ text })
        });
      } catch (err) {
        pushTranscript({
          kind: "error",
          title: "Couldn't update task",
          text: err instanceof Error ? err.message : "Please try again."
        });
      }
    },
    [pushTranscript]
  );

  const handleAbort = useCallback(async () => {
    await apiFetch("/api/abort", { method: "POST" });
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setSessionToken(null);
    eventSourceRef.current?.close();
    setTranscript([]);
    setApprovals([]);
    setSteps([]);
    setScreenPeek(null);
    setInspectorOpen(false);
    setWorkingTurn(null);
    setSessions([]);
    setActiveSessionId(null);
    await refreshAuthStatus();
  };

  const openSecuritySettings = useCallback(() => {
    setApprovalDrawerOpen(false);
    setSettingsTab("security");
    setActiveNav("settings");
  }, []);

  const paletteActions = useMemo<CommandPaletteAction[]>(() => {
    const list: CommandPaletteAction[] = [
      { id: "nav-today", group: "Go to", label: "Today", icon: "nav", onSelect: () => setActiveNav("today") },
      { id: "nav-chat", group: "Go to", label: "Chat", icon: "nav", onSelect: () => setActiveNav("chat") },
      {
        id: "nav-approvals",
        group: "Go to",
        label: approvals.length > 0 ? `Approvals (${approvals.length})` : "Approvals",
        icon: "nav",
        onSelect: () => setActiveNav("approvals")
      },
      {
        id: "nav-workflows",
        group: "Go to",
        label: "Workflows",
        icon: "nav",
        onSelect: () => {
          setActivityTab("workflows");
          setActiveNav("activity");
        }
      },
      {
        id: "nav-workspace",
        group: "Go to",
        label: "Files",
        icon: "nav",
        onSelect: () => {
          setActivityTab("workspace");
          setActiveNav("activity");
        }
      },
      {
        id: "nav-memory",
        group: "Go to",
        label: "Memory",
        icon: "nav",
        onSelect: () => setActiveNav("memory")
      },
      {
        id: "nav-settings",
        group: "Go to",
        label: "Settings",
        icon: "nav",
        onSelect: () => {
          setSettingsTab("security");
          setActiveNav("settings");
        }
      },
      {
        id: "action-new-chat",
        group: "Actions",
        label: "New chat",
        icon: "action",
        onSelect: () => void handleCreateSession()
      },
      {
        id: "action-voice",
        group: "Actions",
        label: "Voice command",
        icon: "action",
        onSelect: () => {
          setAutoFocusVoice(true);
          setActiveNav("chat");
        }
      },
      {
        id: "action-sidebar",
        group: "Actions",
        label: sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
        hint: "⌘B",
        icon: "action",
        onSelect: () => setSidebarCollapsed((c) => !c)
      },
      {
        id: "action-inspector",
        group: "Actions",
        label: inspectorOpen ? "Hide activity" : "Show activity",
        icon: "action",
        onSelect: () => setInspectorOpen((v) => !v)
      },
      {
        id: "action-theme",
        group: "Actions",
        label: darkMode ? "Light mode" : "Dark mode",
        icon: "action",
        onSelect: () => setDarkMode((d) => !d)
      }
    ];

    if (paletteWorkflows.length > 0) {
      for (const wf of paletteWorkflows) {
        list.push({
          id: `wf-${wf.id}`,
          group: "Workflows",
          label: `Run ${wf.name}`,
          hint: wf.scheduleLabel && wf.scheduleLabel !== "Manual" ? wf.scheduleLabel : "Run",
          keywords: [wf.name, wf.summary, wf.id],
          icon: "workflow",
          onSelect: () => void handleSendPrompt(wf.defaultPrompt, { workflowId: wf.id })
        });
      }
    } else {
      list.push({
        id: "mission-briefing",
        group: "Workflows",
        label: "Run Morning Briefing",
        hint: "Run",
        icon: "workflow",
        onSelect: () =>
          void handleSendPrompt(
            "Run my Morning Briefing: summarize unread Gmail headers, upcoming Google Calendar events, and open GitHub PRs/issues in concise Markdown.",
            { workflowId: "morning_briefing" }
          )
      });
    }

    for (const session of sessions) {
      const isCurrent = session.id === activeSessionId;
      list.push({
        id: `chat-${session.id}`,
        group: "Chats",
        label: session.title,
        hint: isCurrent
          ? "Active"
          : new Date(session.updatedAt).toLocaleDateString([], {
              month: "short",
              day: "numeric"
            }),
        keywords: ["chat", "conversation", session.model],
        icon: "chat",
        onSelect: () => {
          setActiveNav("chat");
          void handleSelectSession(session.id);
        }
      });
    }

    for (const file of paletteFiles) {
      list.push({
        id: `file-${file.path}`,
        group: "Files",
        label: file.path,
        hint: file.sizeBytes < 1024 ? `${file.sizeBytes} B` : `${(file.sizeBytes / 1024).toFixed(1)} KB`,
        keywords: ["file", "workspace", file.name, file.path],
        icon: "file",
        onSelect: () => {
          setInitialFilePath(file.path);
          setActivityTab("workspace");
          setActiveNav("activity");
        }
      });
    }

    if (turnActive) {
      list.unshift({
        id: "action-stop-all",
        group: "Running",
        label: "Stop All",
        icon: "stop",
        onSelect: () => void handleAbort()
      });
    }
    return list;
  }, [
    activeSessionId,
    approvals.length,
    darkMode,
    handleAbort,
    handleCreateSession,
    handleSelectSession,
    handleSendPrompt,
    inspectorOpen,
    paletteFiles,
    paletteWorkflows,
    sessions,
    sidebarCollapsed,
    turnActive
  ]);

  if (authLoading || !authStatus) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-[#0B111E] text-sm text-slate-500">
        Loading…
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <AuthGate
        status={authStatus}
        onAuthenticated={() => {
          void refreshAuthStatus();
        }}
      />
    );
  }

  const currentNavLabel =
    activeNav === "settings"
      ? "Settings"
      : DESKTOP_NAV_ITEMS.find((n) => n.key === activeNav)?.label ?? "Today";

  return (
    <div className="h-dvh flex flex-col lg:flex-row bg-background text-foreground overflow-hidden">
      {/* Desktop Left Sidebar */}
      <aside
        data-collapsed={sidebarCollapsed ? "true" : "false"}
        className={`hidden lg:flex shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 ease-out ${
          sidebarCollapsed ? "w-16" : "w-56"
        }`}
      >
        <div
          className={`h-14 flex items-center border-b border-border shrink-0 ${
            sidebarCollapsed ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          {!sidebarCollapsed && (
            <span className="text-sm font-bold tracking-tight text-foreground whitespace-nowrap truncate pl-1">
              Personal AI
            </span>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar (⌘B)" : "Collapse sidebar (⌘B)"}
            className="text-muted-foreground hover:text-foreground"
          >
            <SquarePaddingLeftIcon className="w-4 h-4" />
          </Button>
        </div>

        <nav className={`flex-1 py-3 space-y-1 overflow-y-auto ${sidebarCollapsed ? "px-2" : "px-3"}`}>
          {DESKTOP_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                title={sidebarCollapsed ? item.label : undefined}
                aria-label={item.label}
                onClick={() => {
                  setFocusedApprovalId(null);
                  setActiveNav(item.key);
                }}
                className={`relative w-full flex items-center text-sm font-medium rounded-lg transition-[color,background-color,transform] duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  sidebarCollapsed
                    ? "justify-center px-0 py-2.5"
                    : "justify-between gap-2.5 px-3 py-2"
                } ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                }`}
              >
                <span className={`flex items-center ${sidebarCollapsed ? "" : "gap-2.5 truncate"}`}>
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {item.key === "approvals" && approvals.length > 0 && (
                  <span
                    className={
                      sidebarCollapsed
                        ? "absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono tabular-nums font-bold flex items-center justify-center"
                        : `px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums font-semibold ${
                            active
                              ? "bg-red-500 text-white"
                              : "bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300"
                          }`
                    }
                  >
                    {approvals.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div
          className={`py-2.5 border-t border-border flex flex-col shrink-0 gap-1.5 ${
            sidebarCollapsed ? "px-2 items-center" : "px-3"
          }`}
        >
          <button
            type="button"
            title={sidebarCollapsed ? "Settings" : undefined}
            aria-label="Settings"
            onClick={() => {
              setFocusedApprovalId(null);
              setActiveNav("settings");
            }}
            className={`relative w-full flex items-center text-sm font-medium rounded-lg transition-[color,background-color,transform] duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
              sidebarCollapsed
                ? "justify-center px-0 py-2.5"
                : "justify-between gap-2.5 px-3 py-2"
            } ${
              activeNav === "settings"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            }`}
          >
            <span className={`flex items-center ${sidebarCollapsed ? "" : "gap-2.5 truncate"}`}>
              <Settings className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">Settings</span>}
            </span>
          </button>

          <div
            className={`flex ${
              sidebarCollapsed
                ? "flex-col items-center gap-1"
                : "items-center justify-between gap-2"
            }`}
          >
            <Button
              variant="ghost"
              size={sidebarCollapsed ? "icon-sm" : "sm"}
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              title={darkMode ? "Light mode" : "Dark mode"}
              className="text-muted-foreground"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {!sidebarCollapsed && <span>{darkMode ? "Light" : "Dark"}</span>}
            </Button>
            <Button
              variant="ghost"
              size={sidebarCollapsed ? "icon-sm" : "sm"}
              onClick={() => void handleLogout()}
              aria-label="Lock"
              title="Lock"
              className="text-muted-foreground"
            >
              <LogOut className="w-3.5 h-3.5" />
              {!sidebarCollapsed && <span>Lock</span>}
            </Button>
          </div>
        </div>
      </aside>

      {/* Center Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        <header className="h-14 px-4 sm:px-5 flex items-center justify-between gap-3 border-b border-border bg-card shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hostStatus === "online" ? "bg-emerald-500" : "bg-amber-500"
              }`}
              title={hostStatus === "online" ? "Connected" : "Reconnecting"}
            />
            <span className="text-sm font-semibold text-foreground truncate">
              {currentNavLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPaletteOpen(true)}
              aria-label="Search commands"
              className="text-muted-foreground"
            >
              <Search className="w-3.5 h-3.5" />
              <kbd className="hidden md:inline font-mono text-[10px] text-muted-foreground">
                ⌘K
              </kbd>
            </Button>

            {approvals.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setApprovalDrawerOpen(true)}
                className="border-amber-400 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-950/50"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>{approvals.length}</span>
              </Button>
            )}

            <Button
              variant={inspectorOpen ? "default" : "outline"}
              size="sm"
              onClick={() => setInspectorOpen((v) => !v)}
              aria-label={inspectorOpen ? "Collapse activity" : "Open activity"}
              title={inspectorOpen ? "Collapse activity" : "Open activity"}
              className="hidden lg:inline-flex"
            >
              <SquarePaddingRightIcon className="w-4 h-4" />
              <span>Activity</span>
            </Button>

            {turnActive && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void handleAbort()}
              >
                <Square className="w-3 h-3 fill-current" />
                Stop All
              </Button>
            )}
          </div>
        </header>

        {/* Pinned Mobile Approval Banner */}
        {approvals.length > 0 && activeNav !== "approvals" && (
          <button
            type="button"
            onClick={() => setApprovalDrawerOpen(true)}
            className="lg:hidden px-4 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-300 dark:border-amber-900 flex items-center justify-between gap-3 text-left shrink-0 cursor-pointer animate-fade-in"
          >
            <div className="flex items-center gap-2 min-w-0 text-xs">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="font-semibold text-amber-900 dark:text-amber-100 truncate">
                {approvals.length} approval{approvals.length === 1 ? "" : "s"} waiting
              </span>
            </div>
            <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap shrink-0">
              Review
            </span>
          </button>
        )}

        {/* Main Content + Collapsible Desktop Right Inspector */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main
            className={`flex-1 min-w-0 min-h-0 ${
              activeNav === "chat" || activeNav === "activity" || activeNav === "settings"
                ? "overflow-hidden"
                : "overflow-y-auto"
            }`}
          >
            <div
              key={activeNav}
              className={
                activeNav === "chat" || activeNav === "activity" || activeNav === "settings"
                  ? "h-full animate-view-enter"
                  : "min-h-full animate-view-enter"
              }
            >
            {activeNav === "today" && (
              <TodayView
                approvals={approvals}
                turnActive={turnActive}
                workspaceUser={workspaceUser}
                workspaceSigningIn={workspaceSigningIn}
                workspaceNotice={workspaceNotice}
                onGoogleSignIn={handleGoogleSignIn}
                onGoogleSignOut={handleGoogleSignOut}
                onOpenApprovals={() => setActiveNav("approvals")}
                onOpenActivity={(subTab, filePath) => {
                  if (subTab) setActivityTab(subTab);
                  setInitialFilePath(filePath ?? null);
                  setActiveNav("activity");
                }}
                onAttachFileToConsole={(doc, suggestedPrompt) => {
                  setPendingAttachment({ doc, prompt: suggestedPrompt });
                  setActiveNav("chat");
                }}
                onLaunchPrompt={async (prompt, workflowId) => {
                  await handleSendPrompt(prompt, { workflowId });
                }}
                onOpenVoiceChat={() => {
                  setAutoFocusVoice(true);
                  setActiveNav("chat");
                }}
              />
            )}

            {activeNav === "chat" && (
              <AgentConsoleView
                transcript={transcript}
                approvals={approvals}
                workingTurn={workingTurn}
                turnActive={turnActive}
                passkeysCount={authStatus.passkeysCount}
                totpEnabled={authStatus.totpEnabled}
                sessions={sessions}
                activeSessionId={activeSessionId}
                selectedModel={selectedModel}
                selectedEffort={selectedEffort}
                workspaceUser={workspaceUser}
                workspaceSigningIn={workspaceSigningIn}
                workspaceNotice={workspaceNotice}
                pendingAttachment={pendingAttachment}
                autoFocusVoice={autoFocusVoice}
                onConsumePendingAttachment={() => setPendingAttachment(null)}
                onConsumeAutoFocusVoice={() => setAutoFocusVoice(false)}
                onSelectModel={setSelectedModel}
                onSelectEffort={setSelectedEffort}
                onSelectSession={handleSelectSession}
                onCreateSession={handleCreateSession}
                onRenameSession={handleRenameSession}
                onDeleteSession={handleDeleteSession}
                onSendPrompt={handleSendPrompt}
                onSteerTurn={handleSteerTurn}
                onAbort={handleAbort}
                onNavigateSecurity={openSecuritySettings}
                onGoogleSignIn={handleGoogleSignIn}
                onGoogleSignOut={handleGoogleSignOut}
              />
            )}

            {activeNav === "approvals" && (
              <ApprovalsQueueView
                approvals={approvals}
                workingTurn={workingTurn}
                passkeysCount={authStatus.passkeysCount}
                totpEnabled={authStatus.totpEnabled}
                focusedActionId={focusedApprovalId}
                onNavigateSecurity={openSecuritySettings}
              />
            )}

            {activeNav === "activity" && (
              <ActivityView
                initialTab={activityTab}
                initialFilePath={initialFilePath}
                onConsumeInitialFilePath={() => setInitialFilePath(null)}
                turnActive={turnActive}
                onRunWorkflow={async (workflowId, prompt) => {
                  await handleSendPrompt(prompt, { workflowId });
                }}
                onAttachFileToConsole={(doc, suggestedPrompt) => {
                  setPendingAttachment({ doc, prompt: suggestedPrompt });
                  setActiveNav("chat");
                }}
              />
            )}

            {activeNav === "memory" && <MemoryView />}

            {activeNav === "settings" && (
              <SettingsHubView
                initialTab={settingsTab}
                authStatus={authStatus}
                darkMode={darkMode}
                defaultModel={defaultModel}
                defaultEffort={defaultEffort}
                activityPanelMode={activityPanelMode}
                workspaceUser={workspaceUser}
                workspaceSigningIn={workspaceSigningIn}
                onToggleDarkMode={() => setDarkMode((d) => !d)}
                onChangeDefaultModel={(model) => {
                  setDefaultModel(model);
                  setSelectedModel(model);
                }}
                onChangeDefaultEffort={(effort) => {
                  setDefaultEffort(effort);
                  setSelectedEffort(effort);
                }}
                onChangeActivityPanelMode={setActivityPanelMode}
                onRefreshAuthStatus={refreshAuthStatus}
                onGoogleSignIn={handleGoogleSignIn}
                onGoogleSignOut={handleGoogleSignOut}
                onLogout={handleLogout}
              />
            )}
            </div>
          </main>

          {inspectorOpen && (
            <div className="hidden lg:flex w-80 xl:w-96 shrink-0 h-full overflow-hidden animate-panel-in-right">
              <InspectorPane
                turnActive={turnActive}
                workingTurn={workingTurn}
                steps={steps}
                screenPeek={screenPeek}
                onClose={() => setInspectorOpen(false)}
                onClearScreenPeek={() => setScreenPeek(null)}
                onPauseTakeOver={handleAbort}
                onSteerSkip={async (toolName) => {
                  await handleSteerTurn(
                    `Skip ${toolName} and continue with the remaining steps.`
                  );
                }}
                onRetryStep={async (step) => {
                  await handleSendPrompt(
                    `Retry the failed step ${step.tool} with args ${JSON.stringify(step.args)}.`
                  );
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Phone PWA Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden shrink-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-sm pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5">
          {MOBILE_TAB_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setFocusedApprovalId(null);
                  setActiveNav(item.key);
                }}
                className={`relative min-h-[54px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "text-slate-900 dark:text-slate-100"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                <span className="relative">
                  <Icon className="w-5 h-5" />
                  {item.key === "approvals" && approvals.length > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono tabular-nums font-bold flex items-center justify-center">
                      {approvals.length}
                    </span>
                  )}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Global Pending Approvals Drawer */}
      <ApprovalDrawer
        open={approvalDrawerOpen}
        approvals={approvals}
        workingTurn={workingTurn}
        passkeysCount={authStatus.passkeysCount}
        totpEnabled={authStatus.totpEnabled}
        onClose={() => setApprovalDrawerOpen(false)}
        onNavigateSecurity={openSecuritySettings}
      />

      {/* Global Cmd+K Command Palette */}
      <CommandPalette
        open={paletteOpen}
        actions={paletteActions}
        onClose={() => setPaletteOpen(false)}
      />

      {/* Sonner Toaster */}
      <Toaster theme={darkMode ? "dark" : "light"} position="bottom-right" />
    </div>
  );
}
