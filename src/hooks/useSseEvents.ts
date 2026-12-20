import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { TranscriptItem } from "../components/AgentConsoleView";
import type { ScreenPeekState, StepTraceEntry } from "../components/InspectorPane";
import { apiFetch } from "../lib/api";
import type {
  ChatSession,
  PendingApproval,
  TokenUsageSummary,
  WorkingTurnState
} from "../shared/types";
import type { ActivityPanelMode } from "./useAppPreferences";

interface UseSseEventsOptions {
  authenticated: boolean;
  activityPanelModeRef: MutableRefObject<ActivityPanelMode>;
  setHostStatus: Dispatch<SetStateAction<"online" | "reconnecting">>;
  setApprovals: Dispatch<SetStateAction<PendingApproval[]>>;
  setWorkingTurn: Dispatch<SetStateAction<WorkingTurnState | null>>;
  setTurnActive: Dispatch<SetStateAction<boolean>>;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  setSessions: Dispatch<SetStateAction<ChatSession[]>>;
  setActiveSessionId: Dispatch<SetStateAction<string | null>>;
  setSteps: Dispatch<SetStateAction<StepTraceEntry[]>>;
  setScreenPeek: Dispatch<SetStateAction<ScreenPeekState | null>>;
  setTranscript: Dispatch<SetStateAction<TranscriptItem[]>>;
  pushTranscript: (item: Omit<TranscriptItem, "id" | "timestamp">) => void;
  refreshSessions: () => Promise<void>;
  showToast: (title: string, body: string, actionId?: string) => void;
}

export function useSseEvents(opts: UseSseEventsOptions) {
  const {
    authenticated,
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
  } = opts;

  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!authenticated) {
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
  }, [
    authenticated,
    activityPanelModeRef,
    pushTranscript,
    refreshSessions,
    setActiveSessionId,
    setApprovals,
    setHostStatus,
    setInspectorOpen,
    setScreenPeek,
    setSessions,
    setSteps,
    setTranscript,
    setTurnActive,
    setWorkingTurn,
    showToast
  ]);

  return eventSourceRef;
}
