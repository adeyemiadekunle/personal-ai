import React, { useEffect, useState } from "react";
import {
  Archive,
  Keyboard,
  Layers,
  LogOut,
  Shield,
  SlidersHorizontal
} from "lucide-react";
import type { ActivityPanelMode } from "../App";
import type { WorkspaceUserSummary } from "../lib/googleWorkspace";
import type { AuthStatus } from "../shared/types";
import { ArchitectureExportView } from "./ArchitectureExportView";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { McpTiersView } from "./McpTiersView";
import { SecurityPolicyView } from "./SecurityPolicyView";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Separator,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  toast
} from "./ui";

export type SettingsTab = "security" | "mcp" | "export" | "preferences";

const MODEL_OPTIONS = [
  { id: "gemini-helium", label: "Gemini Helium", supportsEffort: false },
  { id: "gemini-4-neon", label: "Gemini 4 Neon", supportsEffort: true },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", supportsEffort: true },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", supportsEffort: true },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", supportsEffort: false }
] as const;

const EFFORT_OPTIONS = [
  { id: "default", label: "Default" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" }
] as const;

const PANEL_MODE_OPTIONS: Array<{
  id: ActivityPanelMode;
  label: string;
  description: string;
}> = [
  {
    id: "auto",
    label: "Auto-open while running",
    description: "Opens when a task starts and hides once complete."
  },
  {
    id: "keep",
    label: "Auto-open & keep open",
    description: "Opens when a task starts and stays open to review steps."
  },
  {
    id: "manual",
    label: "Manual only",
    description: "Only opens when you click Activity (or on sensitive input pause)."
  }
];

interface SettingsHubViewProps {
  initialTab?: SettingsTab;
  authStatus: AuthStatus;
  darkMode: boolean;
  defaultModel: string;
  defaultEffort: string;
  activityPanelMode: ActivityPanelMode;
  workspaceUser: WorkspaceUserSummary | null;
  workspaceSigningIn: boolean;
  onToggleDarkMode: () => void;
  onChangeDefaultModel: (model: string) => void;
  onChangeDefaultEffort: (effort: string) => void;
  onChangeActivityPanelMode: (mode: ActivityPanelMode) => void;
  onRefreshAuthStatus: () => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function SettingsHubView({
  initialTab = "security",
  authStatus,
  darkMode,
  defaultModel,
  defaultEffort,
  activityPanelMode,
  workspaceUser,
  workspaceSigningIn,
  onToggleDarkMode,
  onChangeDefaultModel,
  onChangeDefaultEffort,
  onChangeActivityPanelMode,
  onRefreshAuthStatus,
  onGoogleSignIn,
  onGoogleSignOut,
  onLogout
}: SettingsHubViewProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const currentModelMeta =
    MODEL_OPTIONS.find((m) => m.id === defaultModel) ?? MODEL_OPTIONS[0];

  const tabs: Array<{
    key: SettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: "security", label: "Security", icon: Shield },
    { key: "mcp", label: "Integrations", icon: Layers },
    { key: "export", label: "Export", icon: Archive },
    { key: "preferences", label: "Preferences", icon: SlidersHorizontal }
  ];

  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        if (
          next === "security" ||
          next === "mcp" ||
          next === "export" ||
          next === "preferences"
        ) {
          setTab(next);
        }
      }}
      className="flex flex-col h-full"
    >
      <div className="px-4 sm:px-6 py-3 border-b border-border bg-card/80 shrink-0 overflow-x-auto">
        <div className="max-w-5xl mx-auto flex items-center">
          <TabsList>
            {tabs.map((item) => {
              const Icon = item.icon;
              return (
                <TabsTrigger key={item.key} value={item.key}>
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
        <div key={tab} className="animate-view-enter">
          {tab === "security" && (
            <SecurityPolicyView
              authStatus={authStatus}
              onRefreshAuthStatus={onRefreshAuthStatus}
            />
          )}
          {tab === "mcp" && <McpTiersView />}
          {tab === "export" && <ArchitectureExportView />}
          {tab === "preferences" && (
            <div className="max-w-3xl mx-auto w-full px-5 sm:px-6 py-7 space-y-6">
              <h1 className="text-xl font-bold tracking-tight text-foreground">
                Preferences
              </h1>

              {/* Assistant Defaults & Panel Behavior */}
              <Card>
                <div className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-foreground">Default model</div>
                    <div className="text-xs text-muted-foreground">
                      Used automatically when starting new conversations.
                    </div>
                  </div>
                  <select
                    aria-label="Default model"
                    value={defaultModel}
                    onChange={(e) => {
                      const next = e.target.value;
                      onChangeDefaultModel(next);
                      const meta = MODEL_OPTIONS.find((m) => m.id === next);
                      if (!meta?.supportsEffort) {
                        onChangeDefaultEffort("default");
                      }
                      toast.success(`Default model set to ${meta?.label ?? next}`);
                    }}
                    className="h-9 px-3 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {MODEL_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <Separator />

                <div className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      Default reasoning effort
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {currentModelMeta.supportsEffort
                        ? "Controls how deeply the assistant plans before acting."
                        : `${currentModelMeta.label} uses automatic effort.`}
                    </div>
                  </div>
                  <select
                    aria-label="Default reasoning effort"
                    value={defaultEffort}
                    disabled={!currentModelMeta.supportsEffort}
                    onChange={(e) => {
                      onChangeDefaultEffort(e.target.value);
                      toast.success(`Default effort set to ${e.target.value}`);
                    }}
                    className="h-9 px-3 text-xs rounded-lg border border-input bg-background text-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {EFFORT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <Separator />

                <div className="p-4 space-y-3">
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      Right Activity panel
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Choose how the desktop Activity timeline opens during tasks.
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {PANEL_MODE_OPTIONS.map((opt) => {
                      const active = activityPanelMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            onChangeActivityPanelMode(opt.id);
                            toast.success(`Activity panel: ${opt.label}`);
                          }}
                          className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                            active
                              ? "border-primary bg-accent/60 text-foreground"
                              : "border-border bg-card hover:bg-muted/40 text-muted-foreground"
                          }`}
                        >
                          <div className="text-xs font-semibold text-foreground">
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-1 leading-snug">
                            {opt.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </Card>

              {/* Appearance & Accounts */}
              <Card>
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-foreground">Dark mode</div>
                    <div className="text-xs text-muted-foreground">
                      {darkMode ? "Dark theme active" : "Light theme active"}
                    </div>
                  </div>
                  <Switch
                    aria-label="Toggle dark mode"
                    checked={darkMode}
                    onCheckedChange={() => onToggleDarkMode()}
                  />
                </div>

                <Separator />

                <div className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-foreground">Google account</div>
                    <div className="text-xs text-muted-foreground">
                      {workspaceUser ? workspaceUser.email ?? "Connected" : "Not connected"}
                    </div>
                  </div>
                  {workspaceUser ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void onGoogleSignOut()}
                    >
                      Sign out
                    </Button>
                  ) : (
                    <GoogleSignInButton
                      onClick={() => void onGoogleSignIn()}
                      loading={workspaceSigningIn}
                      label="Sign in with Google"
                    />
                  )}
                </div>

                <Separator />

                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-foreground">Session</div>
                    <div className="text-xs text-muted-foreground">
                      {authStatus.deviceLabel ?? "Signed in"}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void onLogout()}
                    className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Lock
                  </Button>
                </div>
              </Card>

              {/* Keyboard Shortcuts */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2">
                    <Keyboard className="w-4 h-4 text-muted-foreground" />
                    Shortcuts
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs text-muted-foreground">
                  <div className="flex items-center justify-between py-1">
                    <span>Command palette</span>
                    <kbd className="px-2 py-0.5 font-mono rounded bg-muted text-foreground">
                      ⌘K
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span>Toggle sidebar</span>
                    <kbd className="px-2 py-0.5 font-mono rounded bg-muted text-foreground">
                      ⌘B
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span>Save workspace file</span>
                    <kbd className="px-2 py-0.5 font-mono rounded bg-muted text-foreground">
                      ⌘S
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span>Slash commands in Chat</span>
                    <kbd className="px-2 py-0.5 font-mono rounded bg-muted text-foreground">
                      /
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span>Close dialog or drawer</span>
                    <kbd className="px-2 py-0.5 font-mono rounded bg-muted text-foreground">
                      Esc
                    </kbd>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </div>
    </Tabs>
  );
}
