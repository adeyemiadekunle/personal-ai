import { useCallback, useEffect, useMemo, useState } from "react";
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
import { AppHeader } from "./components/layout/AppHeader";
import { MobileTabs } from "./components/layout/MobileTabs";
import { DESKTOP_NAV_ITEMS, type NavKey } from "./components/layout/navigation";
import { Sidebar } from "./components/layout/Sidebar";
import { MemoryView } from "./components/MemoryView";
import { SettingsHubView, type SettingsTab } from "./components/SettingsHubView";
import { TodayView } from "./components/TodayView";
import { Toaster, toast } from "./components/ui";
import { useAppPreferences, type ActivityPanelMode } from "./hooks/useAppPreferences";
import { useChatSessions } from "./hooks/useChatSessions";
import { useSseEvents } from "./hooks/useSseEvents";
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
  WorkflowItem,
  WorkingTurnState,
  WorkspaceFileEntry
} from "./shared/types";

export type { ActivityPanelMode };

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeNav, setActiveNav] = useState<NavKey>("today");
  const [activityTab, setActivityTab] = useState<ActivityTab>("workflows");
  const [initialFilePath, setInitialFilePath] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("security");

  const {
    darkMode,
    setDarkMode,
    sidebarCollapsed,
    setSidebarCollapsed,
    defaultModel,
    setDefaultModel,
    defaultEffort,
    setDefaultEffort,
    activityPanelMode,
    setActivityPanelMode,
    activityPanelModeRef
  } = useAppPreferences();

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
  const [selectedModel, setSelectedModel] = useState<string>(defaultModel);
  const [selectedEffort, setSelectedEffort] = useState<string>(defaultEffort);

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

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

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
  }, [setSidebarCollapsed]);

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

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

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

  const {
    refreshSessions,
    handleSelectSession,
    handleCreateSession,
    handleDeleteSession,
    handleRenameSession,
    handleSendPrompt,
    handleSteerTurn,
    handleAbort
  } = useChatSessions({
    activeSessionId,
    defaultModel,
    defaultEffort,
    selectedModel,
    selectedEffort,
    setSessions,
    setActiveSessionId,
    setSelectedModel,
    setSelectedEffort,
    setTranscript,
    setSteps,
    setScreenPeek,
    setActiveNav,
    pushTranscript
  });

  const eventSourceRef = useSseEvents({
    authenticated: Boolean(authStatus?.authenticated),
    activityPanelModeRef,
    setHostStatus,
    setApprovals,
    setWorkingTurn,
    setTurnActive,
    setInspectorOpen,
    setSessions,
    setActiveSessionId,
    setSteps,
    setScreenPeek,
    setTranscript,
    pushTranscript,
    refreshSessions,
    showToast
  });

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
        setPaletteFiles((filesRes.value.entries ?? []).filter((e) => e.kind === "file"));
      }
      void refreshSessions();
    })();
    return () => {
      cancelled = true;
    };
  }, [paletteOpen, authStatus?.authenticated, refreshSessions]);

  const handleGoogleSignIn = async () => {
    setWorkspaceSigningIn(true);
    setWorkspaceNotice(null);
    try {
      const res = await signInGoogleWorkspace();
      setWorkspaceUser(res.user);
    } catch (err) {
      setWorkspaceNotice(err instanceof Error ? err.message : "Google sign-in was cancelled.");
    } finally {
      setWorkspaceSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleWorkspace();
    setWorkspaceUser(null);
  };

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

  const handleSelectNav = useCallback((nav: NavKey) => {
    setFocusedApprovalId(null);
    setActiveNav(nav);
  }, []);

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
      { id: "nav-memory", group: "Go to", label: "Memory", icon: "nav", onSelect: () => setActiveNav("memory") },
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
          : new Date(session.updatedAt).toLocaleDateString([], { month: "short", day: "numeric" }),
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
        hint:
          file.sizeBytes < 1024
            ? `${file.sizeBytes} B`
            : `${(file.sizeBytes / 1024).toFixed(1)} KB`,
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
    setDarkMode,
    setSidebarCollapsed,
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
      <Sidebar
        activeNav={activeNav}
        collapsed={sidebarCollapsed}
        darkMode={darkMode}
        approvalsCount={approvals.length}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onSelectNav={handleSelectNav}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onLogout={() => void handleLogout()}
      />

      {/* Center Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        <AppHeader
          title={currentNavLabel}
          activeNav={activeNav}
          hostStatus={hostStatus}
          approvalsCount={approvals.length}
          inspectorOpen={inspectorOpen}
          turnActive={turnActive}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenApprovals={() => setApprovalDrawerOpen(true)}
          onToggleInspector={() => setInspectorOpen((v) => !v)}
          onAbort={() => void handleAbort()}
        />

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

      <MobileTabs
        activeNav={activeNav}
        approvalsCount={approvals.length}
        onSelectNav={handleSelectNav}
      />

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
