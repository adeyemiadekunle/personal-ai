import React, { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Download,
  FileText,
  History,
  ImagePlus,
  Loader2,
  MessageSquare,
  Mic,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  SkipForward,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { WorkspaceUserSummary } from "../lib/googleWorkspace";
import type {
  ChatSession,
  PendingApproval,
  PromptDocumentAttachment,
  PromptImageAttachment,
  TokenUsageSummary,
  WorkingTurnState
} from "../shared/types";
import { ApprovalCard } from "./ApprovalCard";
import { GoogleSignInButton } from "./GoogleSignInButton";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
  toast
} from "./ui";

export interface TranscriptItem {
  id: string;
  kind: "user" | "assistant" | "tool" | "taint" | "system" | "error";
  title?: string;
  text: string;
  timestamp: number;
  meta?: string;
  toolName?: string;
  executionId?: string;
  toolStatus?: "running" | "ok" | "error";
  toolArgs?: string;
  toolResult?: string;
  streamKey?: string;
  usage?: TokenUsageSummary | null;
}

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

const ACCEPTED_DOCS =
  ".pdf,.md,.markdown,.txt,.json,.csv,.ts,.tsx,.js,.jsx,.py,.yml,.yaml,.sql,.html,.css,.log";

const FRIENDLY_TOOL_TITLES: Record<string, string> = {
  "gmail.list_messages": "Checked inbox",
  "gmail.get_message": "Read email",
  "gmail.create_draft": "Saved email draft",
  "gmail.send_email": "Sent email",
  "calendar.list_events": "Checked calendar",
  "calendar.create_event": "Created calendar event",
  "github.list_issues": "Checked GitHub",
  "github.get_pr": "Inspected pull request",
  "github.create_branch": "Created branch",
  "github.merge_pull_request": "Merged pull request",
  "workspace.list_files": "Listed workspace files",
  "workspace.read_file": "Read workspace file",
  "workspace.search_files": "Searched files",
  "workspace.write_file": "Saved file",
  "workspace.delete_file": "Deleted file",
  "shell.exec": "Ran command",
  "computer.screenshot": "Captured screen",
  "computer.click": "Clicked on screen",
  "browser.fetch": "Fetched web page"
};

function friendlyToolTitle(item: TranscriptItem): string {
  const key = item.toolName || item.title || "";
  if (FRIENDLY_TOOL_TITLES[key]) return FRIENDLY_TOOL_TITLES[key];
  return key
    .replace(/^(Invoking|Result ·|Blocked ·)\s*/i, "")
    .replace(/[._]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface AgentConsoleViewProps {
  transcript: TranscriptItem[];
  approvals: PendingApproval[];
  workingTurn: WorkingTurnState | null;
  turnActive: boolean;
  passkeysCount: number;
  totpEnabled: boolean;
  sessions: ChatSession[];
  activeSessionId: string | null;
  selectedModel: string;
  selectedEffort: string;
  workspaceUser: WorkspaceUserSummary | null;
  workspaceSigningIn: boolean;
  workspaceNotice: string | null;
  pendingAttachment?: { doc: PromptDocumentAttachment; prompt: string } | null;
  autoFocusVoice?: boolean;
  onConsumePendingAttachment?: () => void;
  onConsumeAutoFocusVoice?: () => void;
  onSelectModel: (model: string) => void;
  onSelectEffort: (effort: string) => void;
  onSelectSession: (sessionId: string) => Promise<void>;
  onCreateSession: () => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onSendPrompt: (
    prompt: string,
    options?: {
      workflowId?: string;
      images?: PromptImageAttachment[];
      documents?: PromptDocumentAttachment[];
    }
  ) => Promise<void>;
  onSteerTurn: (text: string) => Promise<void>;
  onAbort: () => Promise<void>;
  onNavigateSecurity: () => void;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
}

const STARTERS = [
  {
    label: "Morning briefing",
    description: "Summarize unread mail, calendar, and open PRs",
    workflowId: "morning_briefing",
    prompt:
      "Run my Morning Briefing: list my recent unread Gmail message headers, list my upcoming Google Calendar events for the next 3 days, and list open GitHub issues/PRs in my configured repository, then give me a concise executive briefing in Markdown."
  },
  {
    label: "Draft an email reply",
    description: "Write a reply to my latest unread message for review",
    workflowId: "draft_first_email",
    prompt:
      "List my unread Gmail messages, read the most recent one, and create a concise Gmail draft reply for my review. Always draft first and never send."
  },
  {
    label: "Review workspace files",
    description: "Read my notes and summarize key items",
    prompt:
      "Use workspace.list_files to inspect my workspace, read WELCOME.md, and summarize what is stored."
  },
  {
    label: "Check pull requests",
    description: "Inspect open PRs and flag anything blocking merge",
    workflowId: "pr_readiness",
    prompt:
      "Run a PR Readiness Check: list open pull requests in my configured GitHub repository, inspect the most recently updated open PR if any exist, and summarize whether it is ready to merge. Never merge without my approval."
  }
];

const SLASH_COMMANDS = [
  {
    command: "/briefing",
    label: "Morning briefing",
    description: "Summarize unread mail, calendar, and open PRs",
    workflowId: "morning_briefing",
    prompt:
      "Run my Morning Briefing: list my recent unread Gmail message headers, list my upcoming Google Calendar events for the next 3 days, and list open GitHub issues/PRs in my configured repository, then give me a concise executive briefing in Markdown."
  },
  {
    command: "/draft",
    label: "Draft email reply",
    description: "Draft a reply to your latest unread email",
    workflowId: "draft_first_email",
    prompt:
      "List my unread Gmail messages, read the most recent one, and create a concise Gmail draft reply for my review. Always draft first and never send."
  },
  {
    command: "/pr",
    label: "PR readiness check",
    description: "Review open pull requests and highlight blockers",
    workflowId: "pr_readiness",
    prompt:
      "Run a PR Readiness Check: list open pull requests in my configured GitHub repository, inspect the most recently updated open PR if any exist, and summarize whether it is ready to merge."
  },
  {
    command: "/calendar",
    label: "Upcoming schedule",
    description: "Check upcoming meetings and prep notes",
    prompt:
      "Check my upcoming Google Calendar events for the next 3 days and give me a crisp prep summary with any related emails."
  },
  {
    command: "/files",
    label: "Review workspace files",
    description: "List workspace files and summarize recent notes",
    prompt:
      "List my workspace files, read the most recently updated Markdown notes, and summarize key takeaways."
  },
  {
    command: "/new",
    label: "New conversation",
    description: "Start a fresh chat thread",
    action: "new" as const
  }
];

function safeMarkdownUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url, "https://example.invalid");
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    ) {
      return url;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function formatBytes(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function CollapsibleToolCard({
  item,
  turnActive,
  onSkip,
  onRetry
}: {
  item: TranscriptItem;
  turnActive: boolean;
  onSkip: (toolName: string) => void;
  onRetry: (toolName: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = friendlyToolTitle(item);
  const inferredTool = item.toolName || item.title || "step";
  const status: "running" | "ok" | "error" =
    item.toolStatus ?? (item.kind === "error" ? "error" : "ok");
  const isRunning = status === "running";
  const isError = status === "error";

  const hasSplitIO = Boolean(item.toolArgs || item.toolResult);

  return (
    <Collapsible
      open={expanded}
      onOpenChange={setExpanded}
      className={`rounded-xl border overflow-hidden text-xs transition-colors animate-message-in ${
        isError
          ? "border-red-300 dark:border-red-900/70 bg-red-50/40 dark:bg-red-950/15"
          : "border-border bg-muted/40"
      }`}
    >
      <div className="px-3 py-2 flex items-center justify-between gap-2">
        <CollapsibleTrigger className="flex-1 flex items-center justify-between gap-2 text-left min-w-0 rounded">
          <span className="flex items-center gap-2 min-w-0">
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground shrink-0" />
            ) : isError ? (
              <AlertCircle className="w-3.5 h-3.5 text-destructive shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <span className="font-medium text-foreground truncate">{label}</span>
          </span>
          <span className="flex items-center gap-1.5 shrink-0 text-muted-foreground">
            {isRunning ? (
              <span className="text-[11px]">Running…</span>
            ) : item.meta ? (
              <span className="font-mono tabular-nums text-[11px]">{item.meta}</span>
            ) : null}
            <ChevronRight
              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                expanded ? "rotate-90" : ""
              }`}
            />
          </span>
        </CollapsibleTrigger>

        {turnActive && isRunning && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onSkip(inferredTool)}
            className="h-6 px-2 text-[11px] gap-1"
          >
            <SkipForward className="w-3 h-3" />
            Skip
          </Button>
        )}

        {!turnActive && isError && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onRetry(inferredTool)}
            className="h-6 px-2 text-[11px] gap-1 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300"
          >
            <RotateCcw className="w-3 h-3" />
            Retry
          </Button>
        )}
      </div>

      <CollapsibleContent>
        <div className="px-3.5 pb-3 pt-2.5 border-t border-border space-y-2.5">
          {hasSplitIO ? (
            <>
              {item.toolArgs && item.toolArgs !== "{}" && (
                <div className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Input
                  </div>
                  <pre className="p-2.5 rounded-lg bg-background/80 border border-border/60 font-mono text-[11px] text-muted-foreground overflow-x-auto whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                    {item.toolArgs}
                  </pre>
                </div>
              )}
              {item.toolResult && (
                <div className="space-y-1">
                  <div
                    className={`text-[10px] font-medium uppercase tracking-wide ${
                      isError ? "text-destructive" : "text-muted-foreground"
                    }`}
                  >
                    {isError ? "Error" : "Output"}
                  </div>
                  <pre
                    className={`p-2.5 rounded-lg border font-mono text-[11px] overflow-x-auto whitespace-pre-wrap break-words max-h-60 overflow-y-auto ${
                      isError
                        ? "bg-red-50/50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300"
                        : "bg-background/80 border-border/60 text-muted-foreground"
                    }`}
                  >
                    {item.toolResult}
                  </pre>
                </div>
              )}
              {!item.toolResult && isRunning && (
                <div className="text-[11px] text-muted-foreground">Waiting for result…</div>
              )}
            </>
          ) : (
            <pre className="font-mono text-[11px] text-muted-foreground overflow-x-auto whitespace-pre-wrap break-words max-h-72 overflow-y-auto">
              {item.text}
            </pre>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function AgentConsoleView({
  transcript,
  approvals,
  workingTurn,
  turnActive,
  passkeysCount,
  totpEnabled,
  sessions,
  activeSessionId,
  selectedModel,
  selectedEffort,
  workspaceUser,
  workspaceSigningIn,
  workspaceNotice,
  pendingAttachment,
  autoFocusVoice,
  onConsumePendingAttachment,
  onConsumeAutoFocusVoice,
  onSelectModel,
  onSelectEffort,
  onSelectSession,
  onCreateSession,
  onRenameSession,
  onDeleteSession,
  onSendPrompt,
  onSteerTurn,
  onAbort,
  onNavigateSecurity,
  onGoogleSignIn,
  onGoogleSignOut
}: AgentConsoleViewProps) {
  const [input, setInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [attachedImages, setAttachedImages] = useState<PromptImageAttachment[]>([]);
  const [attachedDocs, setAttachedDocs] = useState<PromptDocumentAttachment[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessionQuery, setSessionQuery] = useState("");
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const filteredSessions = sessions.filter((s) =>
    !sessionQuery.trim()
      ? true
      : s.title.toLowerCase().includes(sessionQuery.trim().toLowerCase())
  );

  // Slash command autocomplete matching when input starts with "/"
  const slashQuery =
    !turnActive && input.startsWith("/") && !input.includes("\n") && !input.includes(" ")
      ? input.toLowerCase()
      : null;
  const matchedSlashCommands = slashQuery
    ? SLASH_COMMANDS.filter(
        (cmd) =>
          cmd.command.startsWith(slashQuery) ||
          cmd.label.toLowerCase().includes(slashQuery.slice(1))
      )
    : [];
  const slashMenuOpen = slashQuery !== null && matchedSlashCommands.length > 0;

  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery]);

  const executeSlashCommand = async (cmd: (typeof SLASH_COMMANDS)[number]) => {
    setInput("");
    if ("action" in cmd && cmd.action === "new") {
      await onCreateSession();
      return;
    }
    if ("prompt" in cmd) {
      await onSendPrompt(cmd.prompt, {
        workflowId: "workflowId" in cmd ? cmd.workflowId : undefined
      });
    }
  };

  const handleExportMarkdown = () => {
    if (transcript.length === 0) return;
    const title = activeSession?.title ?? "Chat Conversation";
    const lines: string[] = [
      `# ${title}`,
      "",
      `_Exported ${new Date().toLocaleString()}_`,
      ""
    ];
    for (const item of transcript) {
      if (item.kind === "user") {
        lines.push(`## You (${new Date(item.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`);
        lines.push("");
        lines.push(item.text);
        lines.push("");
      } else if (item.kind === "assistant") {
        lines.push(`## Assistant (${new Date(item.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`);
        lines.push("");
        lines.push(item.text);
        lines.push("");
      } else if (item.kind === "tool") {
        lines.push(`> **Step:** ${friendlyToolTitle(item)}${item.meta ? ` (${item.meta})` : ""}`);
        lines.push("");
      }
    }
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "chat";
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success("Exported chat as Markdown");
  };

  const lastAssistantId = (() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].kind === "assistant") return transcript[i].id;
    }
    return null;
  })();

  const lastUserPrompt = (() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].kind === "user") return transcript[i].text;
    }
    return null;
  })();

  const handleSaveRename = async (sessionId: string) => {
    const trimmed = editingTitle.trim();
    if (!trimmed || savingRename) {
      setEditingSessionId(null);
      return;
    }
    setSavingRename(true);
    try {
      await onRenameSession(sessionId, trimmed);
      setEditingSessionId(null);
      toast.success("Chat renamed");
    } catch {
      toast.error("Could not rename chat");
    } finally {
      setSavingRename(false);
    }
  };

  const handleCopyReply = async (item: TranscriptItem) => {
    try {
      await navigator.clipboard.writeText(item.text);
      setCopiedId(item.id);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcript.length, approvals.length]);

  useEffect(() => {
    if (pendingAttachment) {
      setAttachedDocs((prev) => {
        if (prev.some((d) => d.name === pendingAttachment.doc.name)) return prev;
        return [...prev.slice(0, 3), pendingAttachment.doc];
      });
      setInput(pendingAttachment.prompt);
      onConsumePendingAttachment?.();
      setTimeout(() => textInputRef.current?.focus(), 0);
    }
  }, [pendingAttachment, onConsumePendingAttachment]);

  useEffect(() => {
    if (autoFocusVoice) {
      onConsumeAutoFocusVoice?.();
      void startRecording();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocusVoice]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
    };
  }, []);

  const currentModelMeta = MODEL_OPTIONS.find((m) => m.id === selectedModel) ?? MODEL_OPTIONS[0];

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadError(null);
    const allowed = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
    const next: PromptImageAttachment[] = [...attachedImages];

    for (const file of Array.from(files)) {
      if (next.length >= 4) {
        setUploadError("You can attach up to 4 images.");
        break;
      }
      if (!allowed.has(file.type)) {
        setUploadError("Only PNG, JPEG, GIF, and WebP images are supported.");
        continue;
      }
      if (file.size > 3.5 * 1024 * 1024) {
        setUploadError(`"${file.name}" is over the 3.5 MB limit.`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Could not read image."));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      next.push({
        name: file.name,
        mimeType: file.type as PromptImageAttachment["mimeType"],
        data: base64
      });
    }
    setAttachedImages(next);
    if (imageInputRef.current) imageInputRef.current.value = "";
  };

  const handleDocumentFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadError(null);
    const next: PromptDocumentAttachment[] = [...attachedDocs];

    for (const file of Array.from(files)) {
      if (next.length >= 4) {
        setUploadError("You can attach up to 4 files.");
        break;
      }
      const isPdf =
        file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (isPdf) {
        if (file.size > 6 * 1024 * 1024) {
          setUploadError(`"${file.name}" is over the 6 MB limit.`);
          continue;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Could not read PDF."));
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
        next.push({
          name: file.name,
          mimeType: "application/pdf",
          encoding: "base64",
          content: base64,
          sizeBytes: file.size
        });
      } else {
        if (file.size > 512 * 1024) {
          setUploadError(`"${file.name}" is over the 512 KB limit.`);
          continue;
        }
        const text = await file.text();
        next.push({
          name: file.name,
          mimeType: file.type || "text/plain",
          encoding: "utf8",
          content: text,
          sizeBytes: file.size
        });
      }
    }
    setAttachedDocs(next);
    if (docInputRef.current) docInputRef.current.value = "";
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setRecording(false);
  };

  const startRecording = async () => {
    setUploadError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setUploadError("Microphone is not available in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : MediaRecorder.isTypeSupported("audio/mp4")
            ? "audio/mp4"
            : "";

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm"
        });
        if (blob.size < 400) return;

        setTranscribing(true);
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? ""));
            reader.onerror = () => reject(new Error("Could not read recording."));
            reader.readAsDataURL(blob);
          });
          const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
          const baseMime = (recorder.mimeType || "audio/webm").split(";")[0];
          const res = await apiFetch<{ ok: boolean; text: string }>("/api/voice/transcribe", {
            method: "POST",
            body: JSON.stringify({ mimeType: baseMime, data: base64 })
          });
          if (res.text) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${res.text}` : res.text));
            setTimeout(() => textInputRef.current?.focus(), 0);
          } else {
            setUploadError("No speech detected.");
          }
        } catch (err) {
          setUploadError(err instanceof Error ? err.message : "Could not transcribe audio.");
        } finally {
          setTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          if (s >= 59) {
            stopRecording();
            return 60;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Microphone permission was denied."
      );
    }
  };

  const handleToggleSpeak = async (item: TranscriptItem) => {
    if (speakingId === item.id) {
      audioElRef.current?.pause();
      audioElRef.current = null;
      setSpeakingId(null);
      return;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
      setSpeakingId(null);
    }

    setLoadingTtsId(item.id);
    setUploadError(null);
    try {
      const res = await apiFetch<{ ok: boolean; mimeType: string; data: string }>(
        "/api/voice/speak",
        {
          method: "POST",
          body: JSON.stringify({ text: item.text })
        }
      );
      const audio = new Audio(`data:${res.mimeType};base64,${res.data}`);
      audioElRef.current = audio;
      setSpeakingId(item.id);
      audio.onended = () => {
        setSpeakingId(null);
        audioElRef.current = null;
      };
      audio.onerror = () => {
        setSpeakingId(null);
        audioElRef.current = null;
      };
      await audio.play();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not play audio.");
      setSpeakingId(null);
    } finally {
      setLoadingTtsId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (
      (!trimmed && attachedImages.length === 0 && attachedDocs.length === 0) ||
      submitting
    ) {
      return;
    }
    setSubmitting(true);
    setInput("");
    const imgs = attachedImages;
    const docs = attachedDocs;
    setAttachedImages([]);
    setAttachedDocs([]);
    try {
      if (turnActive) {
        if (trimmed) {
          await onSteerTurn(trimmed);
        }
      } else {
        const fallbackPrompt =
          docs.length > 0 && imgs.length === 0
            ? "Summarize the attached document(s)."
            : "Look at the attached file(s).";
        await onSendPrompt(trimmed || fallbackPrompt, {
          images: imgs.length > 0 ? imgs : undefined,
          documents: docs.length > 0 ? docs : undefined
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isTainted = Boolean(workingTurn?.tainted);

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      {/* Full-Width Minimal Top Bar */}
      <div className="w-full border-b border-border bg-card/50 shrink-0">
        <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setHistoryOpen(true)}
              className="max-w-[200px] sm:max-w-[250px] justify-between gap-2 font-medium"
              aria-label="Open chat history"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <History className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="truncate">
                  {activeSession ? activeSession.title : "New chat"}
                </span>
              </span>
              {sessions.length > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                  {sessions.length}
                </span>
              )}
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={turnActive}
              onClick={() => void onCreateSession()}
              title="New chat"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </Button>

            {/* Model & Effort Popover Menu powered by @ui-sdk/react/popover */}
            <Popover>
              <PopoverTrigger
                disabled={turnActive}
                className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium rounded-lg text-muted-foreground hover:bg-accent hover:text-accent-foreground transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{currentModelMeta.label}</span>
                <ChevronDown className="w-3 h-3" />
              </PopoverTrigger>
              <PopoverContent align="start" className="w-60 p-3.5 space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-[11px] text-muted-foreground">Model</Label>
                  <select
                    value={selectedModel}
                    onChange={(e) => {
                      const nextModel = e.target.value;
                      onSelectModel(nextModel);
                      const meta = MODEL_OPTIONS.find((m) => m.id === nextModel);
                      if (!meta?.supportsEffort) onSelectEffort("default");
                    }}
                    className="w-full h-8 px-2.5 text-xs rounded-lg border border-input bg-background text-foreground"
                  >
                    {MODEL_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                {currentModelMeta.supportsEffort && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground">Reasoning depth</Label>
                    <select
                      value={selectedEffort}
                      onChange={(e) => onSelectEffort(e.target.value)}
                      className="w-full h-8 px-2.5 text-xs rounded-lg border border-input bg-background text-foreground"
                    >
                      {EFFORT_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </PopoverContent>
            </Popover>

            {transcript.length > 0 && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={handleExportMarkdown}
                title="Export chat as Markdown"
                aria-label="Export chat as Markdown"
                className="text-muted-foreground hover:text-foreground"
              >
                <Download className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {workspaceUser ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void onGoogleSignOut()}
                className="text-muted-foreground"
                title={workspaceUser.email ?? "Google connected"}
              >
                Google connected
              </Button>
            ) : (
              <GoogleSignInButton
                onClick={() => void onGoogleSignIn()}
                loading={workspaceSigningIn}
                label="Connect Google"
              />
            )}
          </div>
        </div>
      </div>

      {/* Notices & Pinned Approvals */}
      {(workspaceNotice || isTainted || approvals.length > 0) && (
        <div className="w-full shrink-0 border-b border-border/60 bg-background/80">
          <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-2.5 space-y-2.5">
            {workspaceNotice && (
              <p className="text-xs text-amber-700 dark:text-amber-400">{workspaceNotice}</p>
            )}

            {isTainted && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/70 text-xs text-amber-900 dark:text-amber-200">
                <span className="flex items-center gap-2 min-w-0 truncate">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="truncate">
                    External content read · Extra verification active for sensitive actions
                  </span>
                </span>
                {turnActive && (
                  <button
                    type="button"
                    onClick={() => void onAbort()}
                    className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline shrink-0 cursor-pointer"
                  >
                    Stop
                  </button>
                )}
              </div>
            )}

            {approvals.length > 0 && (
              <div className="space-y-2.5 max-h-[38vh] overflow-y-auto">
                {approvals.map((appr) => (
                  <ApprovalCard
                    key={appr.actionId}
                    approval={appr}
                    passkeysCount={passkeysCount}
                    totpEnabled={totpEnabled}
                    onNavigateSecurity={onNavigateSecurity}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edge-to-Edge Scrollable Conversation Viewport */}
      <div className="flex-1 min-h-0 w-full overflow-y-auto">
        <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-6 min-h-full flex flex-col">
          {transcript.length === 0 ? (
            <div className="my-auto py-8 w-full">
              <h2 className="text-2xl font-semibold tracking-tight text-foreground mb-6 text-center">
                What can I help with?
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STARTERS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={turnActive || submitting}
                    onClick={() => void onSendPrompt(item.prompt, { workflowId: item.workflowId })}
                    className="text-left p-4 rounded-xl border border-border bg-card hover:bg-accent/50 hover:border-foreground/20 transition-[background-color,border-color,transform] duration-150 active:scale-[0.99] cursor-pointer disabled:opacity-50"
                  >
                    <div className="text-sm font-medium text-foreground">
                      {item.label}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      {item.description}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5 flex-1">
              {transcript.map((item) => {
                const timeStr = new Date(item.timestamp).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit"
                });

                if (item.kind === "user") {
                  return (
                    <div key={item.id} className="flex justify-end animate-message-in">
                      <div className="max-w-[82%] rounded-2xl rounded-br-md px-4 py-2.5 bg-primary text-primary-foreground text-sm leading-relaxed">
                        <div className="whitespace-pre-wrap break-words">{item.text}</div>
                      </div>
                    </div>
                  );
                }

                if (item.kind === "taint") {
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-amber-300 dark:border-amber-900/80 bg-amber-50/60 dark:bg-amber-950/20 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5 animate-message-in"
                    >
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="flex-1">
                        <span className="font-semibold">{item.title}: </span>
                        <span>{item.text}</span>
                      </div>
                    </div>
                  );
                }

                if (item.kind === "error") {
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-red-300 dark:border-red-900/80 bg-red-50/60 dark:bg-red-950/20 px-4 py-3 text-xs text-red-800 dark:text-red-300 animate-message-in"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-semibold">{item.title ?? "Error"}</span>
                        {!turnActive && item.toolName && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void onSendPrompt(`Retry the failed step ${item.toolName}.`)
                            }
                            className="h-6 px-2 text-[11px] gap-1 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Retry
                          </Button>
                        )}
                      </div>
                      <div className="whitespace-pre-wrap break-words">{item.text}</div>
                    </div>
                  );
                }

                if (item.kind === "tool") {
                  return (
                    <CollapsibleToolCard
                      key={item.id}
                      item={item}
                      turnActive={turnActive}
                      onSkip={(toolName) =>
                        void onSteerTurn(`Skip ${toolName} and continue with the rest of the task.`)
                      }
                      onRetry={(toolName) =>
                        void onSendPrompt(`Retry the ${toolName} step cleanly.`)
                      }
                    />
                  );
                }

                if (item.kind === "system") {
                  return (
                    <div
                      key={item.id}
                      className="text-xs text-muted-foreground px-1 flex items-center justify-between gap-3"
                    >
                      <span>
                        <span className="font-medium text-foreground mr-1">
                          {item.title}:
                        </span>
                        {item.text}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] shrink-0">
                        {timeStr}
                      </span>
                    </div>
                  );
                }

                const isSpeaking = speakingId === item.id;
                const isLoadingTts = loadingTtsId === item.id;

                return (
                  <div
                    key={item.id}
                    className="group space-y-2 py-1 text-sm text-foreground animate-message-in"
                  >
                    <div className="space-y-2.5 text-[15px] leading-7 break-words [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:text-sm [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_code]:font-mono [&_code]:text-xs [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-muted [&_pre]:p-3.5 [&_pre]:rounded-xl [&_pre]:bg-slate-900 [&_pre]:text-slate-100 [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs [&_th]:border [&_th]:border-border [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:bg-muted/60 [&_td]:border [&_td]:border-border [&_td]:px-2.5 [&_td]:py-1.5 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3.5 [&_blockquote]:text-muted-foreground">
                      <Markdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ href, children }) => {
                            const safe = safeMarkdownUrl(href);
                            if (!safe) return <span>{children}</span>;
                            return (
                              <a
                                href={safe}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline text-blue-600 dark:text-blue-400"
                              >
                                {children}
                              </a>
                            );
                          }
                        }}
                      >
                        {item.text}
                      </Markdown>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                      <button
                        type="button"
                        disabled={!item.text.trim()}
                        onClick={() => void handleCopyReply(item)}
                        className="inline-flex items-center gap-1 hover:text-foreground disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        disabled={isLoadingTts || !item.text.trim()}
                        onClick={() => void handleToggleSpeak(item)}
                        className="inline-flex items-center gap-1 hover:text-foreground disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        {isLoadingTts ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isSpeaking ? (
                          <VolumeX className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        <span>{isSpeaking ? "Stop" : "Listen"}</span>
                      </button>
                      {item.id === lastAssistantId && !turnActive && lastUserPrompt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => void onSendPrompt(lastUserPrompt)}
                            className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Regenerate</span>
                          </button>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{timeStr}</span>
                    </div>
                  </div>
                );
              })}

              {turnActive && (
                <div
                  className="flex items-center gap-2 py-1 text-xs text-muted-foreground animate-fade-in"
                  aria-live="polite"
                >
                  <span className="inline-flex items-center gap-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/70 animate-typing-dot" />
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-muted-foreground/70 animate-typing-dot"
                      style={{ animationDelay: "140ms" }}
                    />
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-muted-foreground/70 animate-typing-dot"
                      style={{ animationDelay: "280ms" }}
                    />
                  </span>
                  <span>Working…</span>
                </div>
              )}
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Docked Unified Composer */}
      <div className="w-full shrink-0 px-4 sm:px-6 pb-4 pt-2 bg-background">
        <div className="max-w-3xl mx-auto w-full space-y-2">
          {uploadError && (
            <p className="text-xs text-destructive px-1">{uploadError}</p>
          )}

          {/* Inline Slash Commands Menu */}
          {slashMenuOpen && (
            <div
              role="listbox"
              aria-label="Slash commands"
              className="rounded-xl border border-border bg-card shadow-lg p-1.5 space-y-0.5 animate-fade-in"
            >
              {matchedSlashCommands.map((cmd, idx) => (
                <button
                  key={cmd.command}
                  type="button"
                  role="option"
                  aria-selected={idx === slashIndex}
                  onMouseEnter={() => setSlashIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    void executeSlashCommand(cmd);
                  }}
                  className={`w-full px-3 py-2 rounded-lg flex items-center justify-between gap-3 text-left text-xs transition-colors cursor-pointer ${
                    idx === slashIndex
                      ? "bg-accent text-accent-foreground"
                      : "text-foreground hover:bg-muted/50"
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <span className="font-mono font-semibold text-foreground shrink-0">
                      {cmd.command}
                    </span>
                    <span className="text-muted-foreground truncate">
                      {cmd.description}
                    </span>
                  </div>
                  <span className="text-[11px] text-muted-foreground shrink-0 hidden sm:inline">
                    {cmd.label}
                  </span>
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-border bg-card shadow-sm transition-shadow focus-within:ring-2 focus-within:ring-ring/35 overflow-hidden"
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              multiple
              className="hidden"
              onChange={(e) => void handleImageFiles(e.target.files)}
            />
            <input
              ref={docInputRef}
              type="file"
              accept={ACCEPTED_DOCS}
              multiple
              className="hidden"
              onChange={(e) => void handleDocumentFiles(e.target.files)}
            />

            {/* Pending Attachments Inside Composer */}
            {(attachedImages.length > 0 || attachedDocs.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3 pb-1">
                {attachedImages.map((img, idx) => (
                  <div
                    key={`${img.name}-${idx}`}
                    className="flex items-center gap-2 px-2 py-1 rounded-lg border border-border bg-muted/50 text-xs"
                  >
                    <img
                      src={`data:${img.mimeType};base64,${img.data}`}
                      alt={img.name}
                      className="w-5 h-5 rounded object-cover"
                    />
                    <span className="max-w-[130px] truncate text-foreground">
                      {img.name}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${img.name}`}
                      onClick={() =>
                        setAttachedImages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                {attachedDocs.map((doc, idx) => (
                  <div
                    key={`${doc.name}-${idx}`}
                    className="flex items-center gap-2 px-2 py-1 rounded-lg border border-border bg-muted/50 text-xs"
                  >
                    <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <span className="max-w-[150px] truncate text-foreground">
                      {doc.name}
                    </span>
                    {doc.sizeBytes && (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {formatBytes(doc.sizeBytes)}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${doc.name}`}
                      onClick={() =>
                        setAttachedDocs((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <Textarea
              ref={textInputRef}
              value={input}
              onValueChange={(val) => setInput(val)}
              onKeyDown={(e) => {
                if (!slashMenuOpen) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashIndex((i) => (i + 1) % matchedSlashCommands.length);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIndex(
                    (i) => (i - 1 + matchedSlashCommands.length) % matchedSlashCommands.length
                  );
                } else if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  const chosen = matchedSlashCommands[slashIndex] ?? matchedSlashCommands[0];
                  if (chosen) void executeSlashCommand(chosen);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setInput("");
                }
              }}
              autoResize
              submitShortcut="enter"
              rows={1}
              disabled={submitting}
              placeholder={
                recording
                  ? "Listening…"
                  : transcribing
                    ? "Transcribing…"
                    : turnActive
                      ? "Add a note to guide this task…"
                      : "Message, type / for commands, or tap the mic…"
              }
              className="min-h-[46px] max-h-40 w-full resize-none border-0 bg-transparent px-4 pt-3 pb-1 text-sm shadow-none focus-visible:ring-0"
            />

            <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={turnActive || submitting}
                  onClick={() => docInputRef.current?.click()}
                  title="Attach file"
                  aria-label="Attach file"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Paperclip className="w-4 h-4" />
                </Button>

                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={turnActive || submitting}
                  onClick={() => imageInputRef.current?.click()}
                  title="Attach image"
                  aria-label="Attach image"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <ImagePlus className="w-4 h-4" />
                </Button>

                <Button
                  variant={recording ? "destructive" : "ghost"}
                  size={recording ? "sm" : "icon-sm"}
                  disabled={submitting || transcribing}
                  onClick={() => {
                    if (recording) {
                      stopRecording();
                    } else {
                      void startRecording();
                    }
                  }}
                  title={recording ? "Stop recording" : "Voice input"}
                  aria-label={recording ? "Stop recording" : "Start voice input"}
                  className={recording ? "h-8 px-2.5" : "text-muted-foreground hover:text-foreground"}
                >
                  {transcribing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : recording ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      <span className="text-xs font-mono tabular-nums">
                        0:{String(recordSeconds).padStart(2, "0")}
                      </span>
                    </>
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </Button>
              </div>

              <Button
                type="submit"
                size="sm"
                disabled={
                  (!input.trim() && attachedImages.length === 0 && attachedDocs.length === 0) ||
                  submitting ||
                  recording
                }
                className={`rounded-xl h-8 px-3.5 ${
                  turnActive ? "bg-amber-600 text-white hover:bg-amber-700" : ""
                }`}
              >
                {turnActive ? <Compass className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                <span>{turnActive ? "Guide" : "Send"}</span>
              </Button>
            </div>
          </form>
        </div>
      </div>

      {/* Searchable Chat History Drawer */}
      <Sheet
        open={historyOpen}
        onOpenChange={(open) => {
          setHistoryOpen(open);
          if (!open) {
            setEditingSessionId(null);
            setSessionQuery("");
          }
        }}
        side="left"
      >
        <SheetContent side="left" className="max-w-sm">
          <SheetHeader className="pb-3">
            <div className="flex items-center justify-between gap-2 pr-8">
              <SheetTitle>Chat history</SheetTitle>
              <Button
                variant="outline"
                size="sm"
                disabled={turnActive}
                onClick={async () => {
                  await onCreateSession();
                  setHistoryOpen(false);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                New chat
              </Button>
            </div>
            <SheetDescription>
              Search, rename, or switch between saved conversations.
            </SheetDescription>
          </SheetHeader>

          <div className="px-4 py-3 border-b border-border shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="text"
                value={sessionQuery}
                onChange={(e) => setSessionQuery(e.target.value)}
                placeholder="Search conversations…"
                aria-label="Search conversations"
                className="pl-8 h-8 text-xs"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {filteredSessions.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-1.5">
                <MessageSquare className="w-5 h-5 text-muted-foreground mx-auto" />
                <div className="text-xs font-medium text-foreground">
                  {sessionQuery.trim() ? "No matching chats" : "No saved chats yet"}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {sessionQuery.trim()
                    ? "Try a different search term."
                    : "Start a conversation to see it here."}
                </p>
              </div>
            ) : (
              filteredSessions.map((session) => {
                const isActive = session.id === activeSessionId;
                const isEditing = editingSessionId === session.id;
                const updatedLabel = new Date(session.updatedAt).toLocaleDateString([], {
                  month: "short",
                  day: "numeric"
                });

                return (
                  <div
                    key={session.id}
                    className={`group rounded-xl border transition-colors ${
                      isActive
                        ? "border-primary/40 bg-accent/70"
                        : "border-transparent hover:border-border hover:bg-muted/40"
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveRename(session.id);
                        }}
                        className="p-2 flex items-center gap-1.5"
                      >
                        <Input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setEditingSessionId(null);
                            }
                          }}
                          autoFocus
                          maxLength={120}
                          aria-label="Rename conversation"
                          className="h-7 text-xs flex-1"
                        />
                        <Button
                          type="submit"
                          variant="default"
                          size="icon-sm"
                          disabled={savingRename || !editingTitle.trim()}
                          aria-label="Save title"
                          className="h-7 w-7"
                        >
                          <Check className="w-3 h-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => setEditingSessionId(null)}
                          aria-label="Cancel rename"
                          className="h-7 w-7"
                        >
                          <X className="w-3 h-3" />
                        </Button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-1.5 px-2.5 py-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await onSelectSession(session.id);
                            setHistoryOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="text-xs font-medium text-foreground truncate">
                            {session.title}
                          </div>
                          <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-0.5">
                            <span className="truncate">{session.model}</span>
                            <span className="font-mono tabular-nums shrink-0">
                              {updatedLabel}
                            </span>
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 transition-opacity">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => {
                              setEditingSessionId(session.id);
                              setEditingTitle(session.title);
                            }}
                            title="Rename chat"
                            aria-label={`Rename ${session.title}`}
                            className="h-7 w-7 text-muted-foreground hover:text-foreground"
                          >
                            <Pencil className="w-3 h-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={turnActive}
                            onClick={() => void onDeleteSession(session.id)}
                            title="Delete chat"
                            aria-label={`Delete ${session.title}`}
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
