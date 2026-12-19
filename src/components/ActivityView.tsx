import React, { useEffect, useState } from "react";
import { CalendarClock, Database, FolderOpen } from "lucide-react";
import type { PromptDocumentAttachment } from "../shared/types";
import { MemoryView } from "./MemoryView";
import { Tabs, TabsList, TabsTrigger } from "./ui";
import { WorkflowsView } from "./WorkflowsView";
import { WorkspaceView } from "./WorkspaceView";

export type ActivityTab = "workflows" | "workspace" | "memory";

interface ActivityViewProps {
  initialTab?: ActivityTab;
  initialFilePath?: string | null;
  onConsumeInitialFilePath?: () => void;
  turnActive: boolean;
  onRunWorkflow: (workflowId: string, prompt: string) => Promise<void>;
  onAttachFileToConsole: (doc: PromptDocumentAttachment, suggestedPrompt: string) => void;
}

export function ActivityView({
  initialTab = "workflows",
  initialFilePath,
  onConsumeInitialFilePath,
  turnActive,
  onRunWorkflow,
  onAttachFileToConsole
}: ActivityViewProps) {
  const [tab, setTab] = useState<ActivityTab>(initialTab);
  const [localFilePath, setLocalFilePath] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const effectiveFilePath = localFilePath ?? initialFilePath ?? null;

  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        if (next === "workflows" || next === "workspace" || next === "memory") {
          setTab(next);
        }
      }}
      className="flex flex-col h-full"
    >
      <div className="px-4 sm:px-6 py-3 border-b border-border bg-card/80 shrink-0">
        <div className="max-w-5xl mx-auto flex items-center">
          <TabsList>
            <TabsTrigger value="workflows">
              <CalendarClock className="w-3.5 h-3.5" />
              Workflows
            </TabsTrigger>
            <TabsTrigger value="workspace">
              <FolderOpen className="w-3.5 h-3.5" />
              Files
            </TabsTrigger>
            <TabsTrigger value="memory" className="lg:hidden">
              <Database className="w-3.5 h-3.5" />
              Memory
            </TabsTrigger>
          </TabsList>
        </div>
      </div>

      <div
        className={`flex-1 min-h-0 ${
          tab === "workspace" ? "overflow-y-auto lg:overflow-hidden" : "overflow-y-auto"
        }`}
      >
        <div
          key={tab}
          className={tab === "workspace" ? "h-full animate-view-enter" : "animate-view-enter"}
        >
          {tab === "workflows" ? (
            <WorkflowsView
              turnActive={turnActive}
              onRunWorkflow={onRunWorkflow}
              onOpenSavedFile={(filePath) => {
                setLocalFilePath(filePath);
                setTab("workspace");
              }}
            />
          ) : tab === "memory" ? (
            <MemoryView />
          ) : (
            <WorkspaceView
              initialFilePath={effectiveFilePath}
              onConsumeInitialFilePath={() => {
                setLocalFilePath(null);
                onConsumeInitialFilePath?.();
              }}
              onAttachFileToConsole={onAttachFileToConsole}
            />
          )}
        </div>
      </div>
    </Tabs>
  );
}
