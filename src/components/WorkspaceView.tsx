import React, { useCallback, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Download,
  Eye,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  MessageSquarePlus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { PromptDocumentAttachment, WorkspaceFileEntry } from "../shared/types";
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  toast
} from "./ui";

interface WorkspaceViewProps {
  initialFilePath?: string | null;
  onConsumeInitialFilePath?: () => void;
  onAttachFileToConsole: (doc: PromptDocumentAttachment, suggestedPrompt: string) => void;
}

interface SearchMatch {
  path: string;
  line: number;
  preview: string;
}

const MAX_UPLOAD_BYTES = 512 * 1024;
const ACCEPTED_UPLOAD_TYPES =
  ".md,.markdown,.txt,.json,.csv,.ts,.tsx,.js,.jsx,.py,.yml,.yaml,.sql,.html,.css,.log,.xml,.sh";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function guessMimeFromName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".html")) return "text/html";
  if (lower.endsWith(".css")) return "text/css";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "text/yaml";
  return "text/plain";
}

export function WorkspaceView({
  initialFilePath,
  onConsumeInitialFilePath,
  onAttachFileToConsole
}: WorkspaceViewProps) {
  const [entries, setEntries] = useState<WorkspaceFileEntry[]>([]);
  const [matches, setMatches] = useState<SearchMatch[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [fileSize, setFileSize] = useState(0);
  const [loadingFile, setLoadingFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewMarkdown, setPreviewMarkdown] = useState(false);

  const [creatingNew, setCreatingNew] = useState(false);
  const [newFilePath, setNewFilePath] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Unsaved changes guard state
  const [pendingSwitchPath, setPendingSwitchPath] = useState<string | null>(null);

  // Upload & Drag-Drop state
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isDirty = selectedPath !== null && content !== savedContent;

  const loadFiles = useCallback(async (query = "") => {
    setLoading(true);
    setError(null);
    try {
      const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
      const data = await apiFetch<{
        entries: WorkspaceFileEntry[];
        matches: SearchMatch[];
      }>(`/api/workspace/files${qs}`);
      setEntries(data.entries);
      setMatches(data.matches ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load files.");
    } finally {
      setLoading(false);
    }
  }, []);

  const openFileNow = useCallback(async (filePath: string) => {
    setLoadingFile(true);
    setError(null);
    setConfirmDelete(false);
    try {
      const data = await apiFetch<{
        file: { path: string; content: string; sizeBytes: number; updatedAt: number };
      }>(`/api/workspace/file?path=${encodeURIComponent(filePath)}`);
      setSelectedPath(data.file.path);
      setContent(data.file.content);
      setSavedContent(data.file.content);
      setFileSize(data.file.sizeBytes);
      setPreviewMarkdown(data.file.path.toLowerCase().endsWith(".md"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read file.");
    } finally {
      setLoadingFile(false);
    }
  }, []);

  const requestOpenFile = useCallback(
    (filePath: string) => {
      if (filePath === selectedPath) return;
      if (isDirty) {
        setPendingSwitchPath(filePath);
        return;
      }
      void openFileNow(filePath);
    },
    [isDirty, openFileNow, selectedPath]
  );

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // Open specific file when navigated from TodayView or Cmd+K
  useEffect(() => {
    if (!initialFilePath) return;
    if (isDirty && initialFilePath !== selectedPath) {
      setPendingSwitchPath(initialFilePath);
    } else {
      void openFileNow(initialFilePath);
    }
    onConsumeInitialFilePath?.();
  }, [initialFilePath, isDirty, onConsumeInitialFilePath, openFileNow, selectedPath]);

  // Auto-open WELCOME.md or first file on initial load
  useEffect(() => {
    if (initialFilePath || selectedPath || entries.length === 0) return;
    const welcome = entries.find((e) => e.kind === "file" && e.path === "WELCOME.md");
    const firstFile = welcome ?? entries.find((e) => e.kind === "file");
    if (firstFile) {
      void openFileNow(firstFile.path);
    }
  }, [entries, initialFilePath, selectedPath, openFileNow]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!selectedPath) return false;
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        file: { path: string; sizeBytes: number };
      }>("/api/workspace/file", {
        method: "PUT",
        body: JSON.stringify({ path: selectedPath, content })
      });
      setSavedContent(content);
      setFileSize(res.file.sizeBytes);
      toast.success(`Saved ${res.file.path}`);
      await loadFiles(searchQuery);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save file.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [content, loadFiles, searchQuery, selectedPath]);

  // Cmd+S / Ctrl+S keyboard save shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (!selectedPath) return;
        e.preventDefault();
        if (isDirty && !saving) {
          void handleSave();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, isDirty, saving, selectedPath]);

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);

    let uploadedCount = 0;
    let lastUploadedPath: string | null = null;
    const skipped: string[] = [];

    try {
      for (const file of files) {
        if (file.size > MAX_UPLOAD_BYTES) {
          skipped.push(`${file.name} (over 512 KB)`);
          continue;
        }
        const safeName = file.name.replace(/^\/+/, "").replace(/\.\./g, "");
        if (!safeName) continue;
        const text = await file.text();
        await apiFetch("/api/workspace/file", {
          method: "PUT",
          body: JSON.stringify({ path: safeName, content: text })
        });
        uploadedCount += 1;
        lastUploadedPath = safeName;
      }

      if (uploadedCount > 0) {
        await loadFiles(searchQuery);
        toast.success(
          uploadedCount === 1 && lastUploadedPath
            ? `Uploaded ${lastUploadedPath}`
            : `Uploaded ${uploadedCount} files`
        );
        if (lastUploadedPath && !isDirty) {
          await openFileNow(lastUploadedPath);
        }
      }
      if (skipped.length > 0) {
        setError(`Skipped: ${skipped.join(", ")}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload file.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDownload = () => {
    if (!selectedPath) return;
    const blob = new Blob([content], { type: guessMimeFromName(selectedPath) });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = selectedPath.split("/").pop() || "file.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFilePath.trim().replace(/^\/+/, "");
    if (!cleaned) return;
    setError(null);
    try {
      await apiFetch("/api/workspace/file", {
        method: "PUT",
        body: JSON.stringify({
          path: cleaned,
          content: cleaned.endsWith(".md") ? `# ${cleaned}\n\n` : ""
        })
      });
      setCreatingNew(false);
      setNewFilePath("");
      await loadFiles(searchQuery);
      await openFileNow(cleaned);
      setPreviewMarkdown(false);
      toast.success(`Created ${cleaned}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create file.");
    }
  };

  const handleDelete = async () => {
    if (!selectedPath) return;
    setError(null);
    try {
      await apiFetch(`/api/workspace/file?path=${encodeURIComponent(selectedPath)}`, {
        method: "DELETE"
      });
      const removedName = selectedPath;
      setSelectedPath(null);
      setContent("");
      setSavedContent("");
      setConfirmDelete(false);
      toast.success(`Deleted ${removedName}`);
      await loadFiles(searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete file.");
    }
  };

  const handleAskAgent = () => {
    if (!selectedPath) return;
    onAttachFileToConsole(
      {
        name: selectedPath,
        mimeType: guessMimeFromName(selectedPath),
        encoding: "utf8",
        content,
        sizeBytes: fileSize
      },
      `Review "${selectedPath}" from my workspace and suggest key takeaways or improvements.`
    );
  };

  const isMarkdown = selectedPath?.toLowerCase().endsWith(".md") ?? false;
  const filteredEntries = searchQuery.trim()
    ? entries.filter((e) => e.path.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    : entries;

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setDragActive(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
      className="relative max-w-6xl mx-auto w-full px-5 sm:px-6 py-6 flex flex-col lg:h-full gap-4"
    >
      {dragActive && (
        <div className="pointer-events-none absolute inset-3 z-20 rounded-2xl border-2 border-dashed border-primary bg-background/85 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 animate-fade-in">
          <Upload className="w-6 h-6 text-primary" />
          <div className="text-sm font-semibold text-foreground">
            Drop files to upload to your workspace
          </div>
          <p className="text-xs text-muted-foreground">
            Markdown, text, JSON, CSV, and code files up to 512 KB
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 shrink-0">
        <h1 className="text-xl font-bold tracking-tight text-foreground">
          Files
        </h1>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_UPLOAD_TYPES}
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                void handleUploadFiles(e.target.files);
              }
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="w-3.5 h-3.5" />
            {uploading ? "Uploading…" : "Upload"}
          </Button>
          <Button size="sm" onClick={() => setCreatingNew((v) => !v)}>
            <FilePlus2 className="w-3.5 h-3.5" />
            New File
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => void loadFiles(searchQuery)}
            aria-label="Refresh"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {creatingNew && (
        <Card className="p-3.5 shrink-0 animate-fade-in">
          <form onSubmit={handleCreateFile} className="flex flex-wrap items-center gap-2.5">
            <Input
              type="text"
              value={newFilePath}
              onChange={(e) => setNewFilePath(e.target.value)}
              placeholder="Relative path (e.g. notes/sprint-plan.md or scripts/check.json)"
              className="flex-1 min-w-[220px] h-8 text-xs font-mono"
              autoFocus
            />
            <Button type="submit" size="sm" disabled={!newFilePath.trim()}>
              Create
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCreatingNew(false);
                setNewFilePath("");
              }}
            >
              Cancel
            </Button>
          </form>
        </Card>
      )}

      {error && (
        <p className="text-xs text-destructive shrink-0" role="alert">
          {error}
        </p>
      )}

      {/* Split Pane */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Tree & Content Search */}
        <Card className="lg:col-span-4 max-h-60 lg:max-h-none flex flex-col min-h-0 overflow-hidden">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadFiles(searchQuery);
            }}
            className="p-3 border-b border-border flex items-center gap-2 shrink-0"
          >
            <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search files…"
              className="flex-1 text-xs bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </form>

          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {loading ? (
              <div className="p-4 text-xs text-muted-foreground">Loading…</div>
            ) : filteredEntries.length === 0 && matches.length === 0 ? (
              <div className="p-4 text-xs text-muted-foreground">No files found.</div>
            ) : (
              <>
                {filteredEntries.map((entry) => {
                  const active = selectedPath === entry.path;
                  const depth = entry.path.split("/").length - 1;
                  if (entry.kind === "dir") {
                    return (
                      <div
                        key={entry.path}
                        style={{ paddingLeft: `${depth * 12 + 10}px` }}
                        className="flex items-center gap-2 py-1.5 pr-2 text-xs font-medium text-muted-foreground"
                      >
                        <Folder className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{entry.name}</span>
                      </div>
                    );
                  }
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => requestOpenFile(entry.path)}
                      style={{ paddingLeft: `${depth * 12 + 10}px` }}
                      className={`w-full flex items-center justify-between gap-2 py-1.5 pr-2.5 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                        active
                          ? "bg-primary text-primary-foreground font-medium"
                          : "text-foreground/85 hover:bg-accent hover:text-accent-foreground"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FileText className="w-3.5 h-3.5 shrink-0 opacity-75" />
                        <span className="truncate font-mono">{entry.name}</span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums opacity-65 shrink-0">
                        {formatBytes(entry.sizeBytes)}
                      </span>
                    </button>
                  );
                })}

                {matches.length > 0 && (
                  <div className="pt-3 mt-3 border-t border-border space-y-1">
                    <div className="px-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Content Matches ({matches.length})
                    </div>
                    {matches.map((m, idx) => (
                      <button
                        key={`${m.path}-${m.line}-${idx}`}
                        type="button"
                        onClick={() => requestOpenFile(m.path)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-accent cursor-pointer"
                      >
                        <div className="text-[11px] font-mono text-foreground truncate">
                          {m.path}:{m.line}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {m.preview}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </Card>

        {/* Right: Viewer / Editor */}
        <Card className="lg:col-span-8 min-h-[360px] lg:min-h-0 flex flex-col overflow-hidden">
          {!selectedPath ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-muted-foreground">
              <FileCode2 className="w-6 h-6 mb-2 opacity-60" />
              Select a file to view or edit, or drop files here to upload.
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-mono font-semibold text-foreground truncate">
                    {selectedPath}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {formatBytes(fileSize)}
                  </span>
                  {isDirty && (
                    <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      Unsaved
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {isMarkdown && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPreviewMarkdown((v) => !v)}
                    >
                      {previewMarkdown ? (
                        <>
                          <FileCode2 className="w-3.5 h-3.5" />
                          Edit
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </>
                      )}
                    </Button>
                  )}

                  <Button variant="outline" size="sm" onClick={handleAskAgent}>
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    Ask
                  </Button>

                  <Button
                    variant="outline"
                    size="icon-sm"
                    onClick={handleDownload}
                    title="Download file"
                    aria-label={`Download ${selectedPath}`}
                  >
                    <Download className="w-3.5 h-3.5" />
                  </Button>

                  <Button
                    size="sm"
                    disabled={!isDirty || saving}
                    onClick={() => void handleSave()}
                    title="Save file (⌘S)"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? "Saving…" : "Save"}
                  </Button>

                  {confirmDelete ? (
                    <div className="inline-flex items-center gap-1">
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => void handleDelete()}
                      >
                        Confirm
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmDelete(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setConfirmDelete(true)}
                      aria-label="Delete file"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {loadingFile ? (
                <div className="flex-1 p-6 text-xs text-muted-foreground">Opening file…</div>
              ) : previewMarkdown && isMarkdown ? (
                <div className="flex-1 overflow-y-auto p-6 space-y-3 text-sm text-foreground leading-relaxed [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_code]:font-mono [&_code]:text-xs [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-muted [&_pre]:p-3 [&_pre]:rounded-lg [&_pre]:bg-slate-900 [&_pre]:text-slate-100 [&_pre]:overflow-x-auto">
                  <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
                </div>
              ) : (
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  spellCheck={false}
                  aria-label={`Edit ${selectedPath}`}
                  className="flex-1 w-full p-4 font-mono text-xs leading-relaxed bg-muted/20 text-foreground resize-none focus:outline-none"
                />
              )}
            </>
          )}
        </Card>
      </div>

      {/* Unsaved Changes Guard Dialog */}
      <Dialog
        open={pendingSwitchPath !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSwitchPath(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>
              You have unsaved edits in{" "}
              <span className="font-mono text-foreground">{selectedPath}</span>. What would you
              like to do before opening{" "}
              <span className="font-mono text-foreground">{pendingSwitchPath}</span>?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 pt-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPendingSwitchPath(null)}
            >
              Stay
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const target = pendingSwitchPath;
                setPendingSwitchPath(null);
                if (target) void openFileNow(target);
              }}
            >
              Discard changes
            </Button>
            <Button
              size="sm"
              disabled={saving}
              onClick={async () => {
                const target = pendingSwitchPath;
                const saved = await handleSave();
                if (saved && target) {
                  setPendingSwitchPath(null);
                  await openFileNow(target);
                }
              }}
            >
              <Save className="w-3.5 h-3.5" />
              Save &amp; switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
