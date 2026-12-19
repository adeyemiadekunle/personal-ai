import type {
  EpisodicMemoryItem,
  SemanticMemoryItem,
  WorkingTurnState
} from "../../shared/types.ts";
import type { AgentDatabase } from "../db/sqlite.ts";

/**
 * Three-Tier Memory System backed by SQLite (WAL mode) + FTS5:
 *   1. Working: current active turn, tools called, taint status
 *   2. Episodic: completed workflows, briefings, audit history
 *   3. Semantic: long-term preferences & rules indexed via FTS5
 */
export class MemoryManager {
  private readonly db: AgentDatabase;
  private activeTurn: WorkingTurnState | null = null;

  constructor(db: AgentDatabase) {
    this.db = db;
  }

  startWorkingTurn(turnId: string, prompt: string, workflowId?: string): WorkingTurnState {
    const state: WorkingTurnState = {
      turnId,
      prompt,
      workflowId,
      tainted: false,
      taintSources: [],
      toolsCalled: [],
      startedAt: Date.now(),
      active: true
    };
    this.activeTurn = state;
    return state;
  }

  getWorkingTurn(): WorkingTurnState | null {
    return this.activeTurn;
  }

  finishWorkingTurn(summary: string): EpisodicMemoryItem | null {
    if (!this.activeTurn) return null;
    const finished = this.activeTurn;
    finished.active = false;
    const episodic = this.db.addEpisodicMemory({
      turnId: finished.turnId,
      workflow: finished.workflowId ?? "interactive_chat",
      summary: summary.slice(0, 600),
      toolsUsed: [...finished.toolsCalled],
      tainted: finished.tainted
    });
    return episodic;
  }

  recallSemanticForPrompt(prompt: string): SemanticMemoryItem[] {
    const matched = this.db.searchSemanticFts(prompt, 5);
    const highPriority = this.db
      .listSemanticMemory()
      .filter((m) => m.active && m.priority === "high");

    const byId = new Map<number, SemanticMemoryItem>();
    for (const item of [...highPriority, ...matched]) {
      byId.set(item.id, item);
    }
    return [...byId.values()].slice(0, 8);
  }

  buildMemoryContextBlock(prompt: string): string {
    const semantic = this.recallSemanticForPrompt(prompt);
    const recentEpisodic = this.db.listEpisodicMemory(3);

    const semLines = semantic.map(
      (s) => `- [${s.category}${s.priority === "high" ? " / High Priority" : ""}] ${s.ruleText}`
    );
    const epLines = recentEpisodic.map(
      (e) =>
        `- (${new Date(e.createdAt).toISOString().slice(0, 16)} · ${e.workflow}${e.tainted ? " · tainted" : ""}) ${e.summary}`
    );

    return [
      "Semantic User Preferences (retrieved from SQLite FTS5 — still subordinate to host PolicyEngine):",
      semLines.length > 0 ? semLines.join("\n") : "- None configured.",
      "",
      "Recent Episodic Memory:",
      epLines.length > 0 ? epLines.join("\n") : "- No prior turns recorded yet."
    ].join("\n");
  }
}
