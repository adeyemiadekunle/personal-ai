import React, { useEffect, useMemo, useState } from "react";
import {
  BookmarkPlus,
  Check,
  Pencil,
  Plus,
  Search,
  Trash2,
  X
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type {
  EpisodicMemoryItem,
  SemanticMemoryItem,
  WorkingTurnState
} from "../shared/types";
import { Button, Card, Input, Switch, toast } from "./ui";

interface MemoryResponse {
  working: WorkingTurnState | null;
  semantic: SemanticMemoryItem[];
  episodic: EpisodicMemoryItem[];
  fts5Ready: boolean;
  queryApplied: string | null;
}

type StatusFilter = "all" | "active" | "paused" | "high";

function workflowToTopic(workflow: string): string {
  const cleaned = workflow.replace(/_/g, " ").trim();
  if (!cleaned) return "Notes";
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 32);
}

export function MemoryView() {
  const [data, setData] = useState<MemoryResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const [category, setCategory] = useState("Preferences");
  const [ruleText, setRuleText] = useState("");
  const [priority, setPriority] = useState<"normal" | "high">("normal");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Inline edit state for saved rules
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCategory, setEditCategory] = useState("");
  const [editRuleText, setEditRuleText] = useState("");
  const [editPriority, setEditPriority] = useState<"normal" | "high">("normal");
  const [savingEdit, setSavingEdit] = useState(false);

  // Promote episodic summary to saved rule state
  const [promotingEpId, setPromotingEpId] = useState<number | null>(null);
  const [promoteCategory, setPromoteCategory] = useState("");
  const [promoteText, setPromoteText] = useState("");
  const [promotePriority, setPromotePriority] = useState<"normal" | "high">("normal");
  const [savingPromote, setSavingPromote] = useState(false);

  const loadMemory = async (q = "") => {
    setError(null);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
      const res = await apiFetch<MemoryResponse>(`/api/memory${qs}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load memory.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMemory();
  }, []);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of data?.semantic ?? []) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [data?.semantic]);

  const filteredRules = useMemo(() => {
    const list = data?.semantic ?? [];
    return list.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) {
        return false;
      }
      if (statusFilter === "active" && !item.active) return false;
      if (statusFilter === "paused" && item.active) return false;
      if (statusFilter === "high" && item.priority !== "high") return false;
      return true;
    });
  }, [data?.semantic, selectedCategory, statusFilter]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void loadMemory(searchQuery);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleText.trim()) return;
    setError(null);
    try {
      await apiFetch("/api/memory/semantic", {
        method: "POST",
        body: JSON.stringify({ category, ruleText, priority })
      });
      setRuleText("");
      toast.success("Rule saved");
      await loadMemory(searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save rule.");
    }
  };

  const startEditing = (item: SemanticMemoryItem) => {
    setEditingId(item.id);
    setEditCategory(item.category);
    setEditRuleText(item.ruleText);
    setEditPriority(item.priority);
  };

  const handleSaveEdit = async (e: React.FormEvent, id: number) => {
    e.preventDefault();
    if (!editCategory.trim() || !editRuleText.trim() || savingEdit) return;
    setSavingEdit(true);
    setError(null);
    try {
      await apiFetch(`/api/memory/semantic/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          category: editCategory.trim(),
          ruleText: editRuleText.trim(),
          priority: editPriority
        })
      });
      setEditingId(null);
      toast.success("Rule updated");
      await loadMemory(searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update rule.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggle = async (item: SemanticMemoryItem, nextActive: boolean) => {
    await apiFetch(`/api/memory/semantic/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ active: nextActive })
    });
    await loadMemory(searchQuery);
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/memory/semantic/${id}`, { method: "DELETE" });
    if (editingId === id) setEditingId(null);
    toast.success("Rule deleted");
    await loadMemory(searchQuery);
  };

  const openPromoteSummary = (ep: EpisodicMemoryItem) => {
    setPromotingEpId(ep.id);
    setPromoteCategory(workflowToTopic(ep.workflow));
    const condensed = ep.summary.replace(/\s+/g, " ").trim().slice(0, 260);
    setPromoteText(condensed);
    setPromotePriority("normal");
  };

  const handlePromoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteCategory.trim() || !promoteText.trim() || savingPromote) return;
    setSavingPromote(true);
    setError(null);
    try {
      await apiFetch("/api/memory/semantic", {
        method: "POST",
        body: JSON.stringify({
          category: promoteCategory.trim(),
          ruleText: promoteText.trim(),
          priority: promotePriority
        })
      });
      setPromotingEpId(null);
      toast.success("Saved summary as rule");
      await loadMemory(searchQuery);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save rule.");
    } finally {
      setSavingPromote(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto w-full px-5 sm:px-6 py-7 space-y-8">
      <h1 className="text-xl font-bold tracking-tight text-foreground">
        Memory
      </h1>

      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      {/* Only display active turn context when a turn is actually running */}
      {data?.working && (
        <Card className="p-4 space-y-1 text-xs">
          <div className="font-semibold text-foreground">Active task</div>
          <div className="text-muted-foreground">{data.working.prompt}</div>
        </Card>
      )}

      {/* Saved Rules */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">
            Saved Rules
            {data && (
              <span className="ml-2 text-xs font-normal font-mono tabular-nums text-muted-foreground">
                {filteredRules.length}
                {filteredRules.length !== data.semantic.length ? ` / ${data.semantic.length}` : ""}
              </span>
            )}
          </h2>

          <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search rules…"
                className="w-48 sm:w-52 h-8 pl-8 text-xs"
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="h-8 px-2.5 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="high">High priority</option>
            </select>
            <Button type="submit" variant="outline" size="sm">
              Search
            </Button>
            {data?.queryApplied && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearchQuery("");
                  void loadMemory("");
                }}
              >
                Clear
              </Button>
            )}
          </form>
        </div>

        {/* Category Filter Tabs */}
        {categories.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by topic">
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                selectedCategory === "all"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              All topics
            </button>
            {categories.map(([cat, count]) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  selectedCategory === cat
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {cat}
                <span className="ml-1.5 font-mono text-[10px] opacity-75">{count}</span>
              </button>
            ))}
          </div>
        )}

        <Card className="p-3.5">
          <form onSubmit={handleAdd} className="flex flex-col md:flex-row gap-2.5">
            <Input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Topic"
              className="md:w-32 text-xs"
              required
            />
            <Input
              type="text"
              value={ruleText}
              onChange={(e) => setRuleText(e.target.value)}
              placeholder="Add a preference or instruction to remember…"
              className="flex-1 text-xs"
              required
            />
            <select
              aria-label="Priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value === "high" ? "high" : "normal")}
              className="md:w-28 h-9 px-3 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </select>
            <Button type="submit" size="default" className="shrink-0">
              <Plus className="w-3.5 h-3.5" />
              Add
            </Button>
          </form>
        </Card>

        <Card className="divide-y divide-border overflow-hidden">
          {loading ? (
            <div className="p-5 text-xs text-muted-foreground">Loading…</div>
          ) : !data || filteredRules.length === 0 ? (
            <div className="p-5 text-xs text-muted-foreground flex flex-wrap items-center justify-between gap-2">
              <span>
                {data && data.semantic.length > 0
                  ? "No rules match the current filter."
                  : "No saved rules yet."}
              </span>
              {(selectedCategory !== "all" || statusFilter !== "all") && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSelectedCategory("all");
                    setStatusFilter("all");
                  }}
                >
                  Reset filters
                </Button>
              )}
            </div>
          ) : (
            filteredRules.map((item) => {
              const isEditing = editingId === item.id;

              if (isEditing) {
                return (
                  <form
                    key={item.id}
                    onSubmit={(e) => void handleSaveEdit(e, item.id)}
                    className="p-4 bg-muted/30 space-y-2.5 animate-fade-in"
                  >
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Input
                        type="text"
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        placeholder="Topic"
                        maxLength={40}
                        className="sm:w-36 h-8 text-xs"
                        required
                      />
                      <Input
                        type="text"
                        value={editRuleText}
                        onChange={(e) => setEditRuleText(e.target.value)}
                        placeholder="Rule instruction…"
                        maxLength={400}
                        className="flex-1 h-8 text-xs"
                        autoFocus
                        required
                      />
                      <select
                        aria-label="Edit priority"
                        value={editPriority}
                        onChange={(e) =>
                          setEditPriority(e.target.value === "high" ? "high" : "normal")
                        }
                        className="sm:w-28 h-8 px-2.5 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="normal">Normal</option>
                        <option value="high">High</option>
                      </select>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingId(null)}
                      >
                        <X className="w-3.5 h-3.5" />
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={savingEdit}>
                        <Check className="w-3.5 h-3.5" />
                        {savingEdit ? "Saving…" : "Save"}
                      </Button>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={item.id}
                  className="p-4 flex items-start justify-between gap-4 hover:bg-muted/30 transition-colors"
                >
                  <div className={`space-y-1 min-w-0 ${!item.active ? "opacity-60" : ""}`}>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {item.category}
                      </span>
                      {item.priority === "high" && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            High priority
                          </span>
                        </>
                      )}
                      {!item.active && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Paused</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm text-foreground break-words">{item.ruleText}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Switch
                      checked={item.active}
                      onCheckedChange={(checked) => void handleToggle(item, checked)}
                      aria-label={item.active ? "Pause rule" : "Enable rule"}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => startEditing(item)}
                      aria-label="Edit rule"
                      title="Edit rule"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => void handleDelete(item.id)}
                      aria-label="Delete rule"
                      title="Delete rule"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </Card>
      </section>

      {/* Recent Summaries */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Recent Summaries
          </h2>
          <span className="text-xs text-muted-foreground">
            Promote useful takeaways into permanent rules
          </span>
        </div>

        <Card className="divide-y divide-border overflow-hidden">
          {!data || data.episodic.length === 0 ? (
            <div className="p-5 text-xs text-muted-foreground">
              Completed summaries will appear here.
            </div>
          ) : (
            data.episodic.map((ep) => {
              const isPromoting = promotingEpId === ep.id;
              return (
                <div key={ep.id} className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {ep.workflow.replace(/_/g, " ")}
                    </span>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono tabular-nums">
                        {new Date(ep.createdAt).toLocaleString()}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          isPromoting ? setPromotingEpId(null) : openPromoteSummary(ep)
                        }
                        className="h-7 px-2.5 text-[11px]"
                      >
                        <BookmarkPlus className="w-3 h-3" />
                        {isPromoting ? "Close" : "Save as rule"}
                      </Button>
                    </div>
                  </div>
                  <p className="text-sm text-foreground/90 leading-relaxed">
                    {ep.summary}
                  </p>

                  {isPromoting && (
                    <form
                      onSubmit={(e) => void handlePromoteSubmit(e)}
                      className="rounded-xl border border-border bg-muted/35 p-3 space-y-2.5 animate-fade-in"
                    >
                      <div className="text-[11px] font-medium text-muted-foreground">
                        Refine and save into permanent memory
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <Input
                          type="text"
                          value={promoteCategory}
                          onChange={(e) => setPromoteCategory(e.target.value)}
                          placeholder="Topic"
                          maxLength={40}
                          className="sm:w-36 h-8 text-xs"
                          required
                        />
                        <Input
                          type="text"
                          value={promoteText}
                          onChange={(e) => setPromoteText(e.target.value)}
                          placeholder="Rule to remember…"
                          maxLength={400}
                          className="flex-1 h-8 text-xs"
                          autoFocus
                          required
                        />
                        <select
                          aria-label="Rule priority"
                          value={promotePriority}
                          onChange={(e) =>
                            setPromotePriority(
                              e.target.value === "high" ? "high" : "normal"
                            )
                          }
                          className="sm:w-28 h-8 px-2.5 text-xs rounded-lg border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <option value="normal">Normal</option>
                          <option value="high">High</option>
                        </select>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setPromotingEpId(null)}
                        >
                          Cancel
                        </Button>
                        <Button type="submit" size="sm" disabled={savingPromote}>
                          <Check className="w-3.5 h-3.5" />
                          {savingPromote ? "Saving…" : "Save rule"}
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })
          )}
        </Card>
      </section>
    </div>
  );
}
