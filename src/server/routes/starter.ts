import { Router } from "express";
import type { AppContext } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";
import {
  buildStarterZipBuffer,
  listStarterFiles,
  readStarterFileContent
} from "../starterExport.ts";

export function createStarterRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { rootDir } = ctx;

  router.get("/api/starter/files", requireAuth, (_req, res) => {
    res.json({ files: listStarterFiles(rootDir) });
  });

  router.get("/api/starter/file", requireAuth, (req, res) => {
    const target = typeof req.query.path === "string" ? req.query.path : "";
    const content = readStarterFileContent(rootDir, target);
    if (content === null) {
      res.status(404).json({ error: "Starter file not found." });
      return;
    }
    res.json({ path: target, content });
  });

  router.get("/api/starter/download", requireAuth, async (_req, res) => {
    try {
      const zipBuffer = await buildStarterZipBuffer(rootDir);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="personal-ai-bot-v2.zip"');
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to generate archive." });
    }
  });

  return router;
}
