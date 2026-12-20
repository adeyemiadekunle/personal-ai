import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { TranscriptItem } from "../components/AgentConsoleView";
import type { ScreenPeekState, StepTraceEntry } from "../components/InspectorPane";
import type { NavKey } from "../components/layout/navigation";
import { apiFetch } from "../lib/api";
import type {
  ChatSession,
  PromptDocumentAttachment,
  PromptImageAttachment,
  StoredTranscriptItem
} from "../shared/types";

interface UseChatSessionsOptions {
  activeSessionId: string | null;
  defaultModel: string;
  defaultEffort: string;
  selectedModel: string;
  selectedEffort: string;
  setSessions: Dispatch<SetStateAction<ChatSession[]>>;
  setActiveSessionId: Dispatch<SetStateAction<string | null>>;
  setSelectedModel: Dispatch<SetStateAction<string>>;
  setSelectedEffort: Dispatch<SetStateAction<string>>;
  setTranscript: Dispatch<SetStateAction<TranscriptItem[]>>;
  setSteps: Dispatch<SetStateAction<StepTraceEntry[]>>;
  setScreenPeek: Dispatch<SetStateAction<ScreenPeekState | null>>;
  setActiveNav: Dispatch<SetStateAction<NavKey>>;
  pushTranscript: (item: Omit<TranscriptItem, "id" | "timestamp">) => void;
}

export function useChatSessions(opts: UseChatSessionsOptions) {
  const {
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
  } = opts;

  const refreshSessions = useCallback(async () => {
    try {
      const res = await apiFetch<{ sessions: ChatSession[] }>("/api/sessions");
      setSessions(res.sessions);
    } catch {
      // ignore if unauthenticated
    }
  }, [setSessions]);

  const handleSelectSession = useCallback(
    async (sessionId: string) => {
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
    },
    [setActiveSessionId, setSelectedEffort, setSelectedModel, setTranscript]
  );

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
  }, [
    defaultEffort,
    defaultModel,
    refreshSessions,
    setActiveNav,
    setActiveSessionId,
    setScreenPeek,
    setSelectedEffort,
    setSelectedModel,
    setSteps,
    setTranscript
  ]);

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      await apiFetch(`/api/sessions/${sessionId}`, { method: "DELETE" });
      if (activeSessionId === sessionId) {
        setActiveSessionId(null);
        setTranscript([]);
      }
      await refreshSessions();
    },
    [activeSessionId, refreshSessions, setActiveSessionId, setTranscript]
  );

  const handleRenameSession = useCallback(
    async (sessionId: string, title: string) => {
      await apiFetch<{ session: ChatSession }>(`/api/sessions/${sessionId}`, {
        method: "PATCH",
        body: JSON.stringify({ title })
      });
      await refreshSessions();
    },
    [refreshSessions]
  );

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
    [
      activeSessionId,
      pushTranscript,
      refreshSessions,
      selectedEffort,
      selectedModel,
      setActiveNav,
      setActiveSessionId
    ]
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

  return {
    refreshSessions,
    handleSelectSession,
    handleCreateSession,
    handleDeleteSession,
    handleRenameSession,
    handleSendPrompt,
    handleSteerTurn,
    handleAbort
  };
}
