import { Router } from "express";
import type { AppContext } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";
import {
  deleteWorkspaceFile,
  listWorkspaceTree,
  readWorkspaceFile,
  searchWorkspaceFiles,
  writeWorkspaceFile
} from "../tools/workspaceFiles.ts";

export function createWorkspaceRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { config, db } = ctx;

  router.get("/api/workspace/files", requireAuth, (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const entries = listWorkspaceTree(config.workspaceDir);
      const matches = q ? searchWorkspaceFiles(config.workspaceDir, q) : [];
      res.json({ workspaceDir: config.workspaceDir, entries, matches });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to list workspace files." });
    }
  });

  router.get("/api/workspace/file", requireAuth, (req, res) => {
    const relPath = typeof req.query.path === "string" ? req.query.path : "";
    try {
      const file = readWorkspaceFile(config.workspaceDir, relPath);
      res.json({ file });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to read workspace file." });
    }
  });

  router.put("/api/workspace/file", requireAuth, (req, res) => {
    const relPath = typeof req.body?.path === "string" ? req.body.path : "";
    const content = typeof req.body?.content === "string" ? req.body.content : "";
    try {
      const saved = writeWorkspaceFile(config.workspaceDir, relPath, content);
      db.appendAudit({
        event: saved.created ? "workspace_file_created_ui" : "workspace_file_updated_ui",
        tool: "workspace.write_file",
        tier: 1,
        tainted: false,
        outcome: "ok",
        detail: saved.path
      });
      res.json({ ok: true, file: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to save workspace file." });
    }
  });

  router.delete("/api/workspace/file", requireAuth, (req, res) => {
    const relPath = typeof req.query.path === "string" ? req.query.path : "";
    try {
      const removed = deleteWorkspaceFile(config.workspaceDir, relPath);
      db.appendAudit({
        event: "workspace_file_deleted_ui",
        tool: "workspace.delete_file",
        tier: 2,
        tainted: false,
        outcome: "ok",
        detail: removed.path
      });
      res.json({ ok: true, removed });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to delete workspace file." });
    }
  });

  return router;
}
