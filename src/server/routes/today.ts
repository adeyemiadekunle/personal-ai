import crypto from "node:crypto";
import { Router } from "express";
import type { AppContext } from "../context.ts";
import { createRequireAuth } from "../middleware/auth.ts";
import { listWorkspaceTree } from "../tools/workspaceFiles.ts";

export function createTodayRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx.db);
  const { config, db, memory, queue } = ctx;

  router.get("/api/today", requireAuth, async (req, res) => {
    const googleToken =
      typeof req.headers["x-google-access-token"] === "string"
        ? req.headers["x-google-access-token"].trim()
        : "";

    let calendarEvents: Array<{
      id: string;
      summary: string;
      start: string;
      end: string;
      location?: string;
    }> = [];
    let gmailMessages: Array<{
      id: string;
      from: string;
      subject: string;
      date: string;
      snippet: string;
    }> = [];
    let googleError: string | null = null;

    if (googleToken) {
      const nowIso = new Date().toISOString();
      const endIso = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
      const [calRes, mailRes] = await Promise.allSettled([
        fetch(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(nowIso)}&timeMax=${encodeURIComponent(endIso)}&singleEvents=true&orderBy=startTime&maxResults=6`,
          {
            headers: { Authorization: `Bearer ${googleToken}` },
            signal: AbortSignal.timeout(5000)
          }
        ),
        fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread&maxResults=5", {
          headers: { Authorization: `Bearer ${googleToken}` },
          signal: AbortSignal.timeout(5000)
        })
      ]);

      if (calRes.status === "fulfilled" && calRes.value.ok) {
        const calData = (await calRes.value.json()) as {
          items?: Array<{
            id?: string;
            summary?: string;
            location?: string;
            start?: { dateTime?: string; date?: string };
            end?: { dateTime?: string; date?: string };
          }>;
        };
        calendarEvents = (calData.items ?? []).map((ev) => ({
          id: ev.id ?? crypto.randomUUID(),
          summary: ev.summary ?? "(Untitled Event)",
          start: ev.start?.dateTime ?? ev.start?.date ?? "",
          end: ev.end?.dateTime ?? ev.end?.date ?? "",
          location: ev.location
        }));
      } else if (calRes.status === "fulfilled" && calRes.value.status === 401) {
        googleError =
          "Google Workspace session expired. Reconnect Google to refresh Gmail & Calendar.";
      }

      if (mailRes.status === "fulfilled" && mailRes.value.ok) {
        const listData = (await mailRes.value.json()) as { messages?: Array<{ id: string }> };
        const ids = (listData.messages ?? []).slice(0, 5);
        const headers = await Promise.allSettled(
          ids.map(async (m) => {
            const r = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
              {
                headers: { Authorization: `Bearer ${googleToken}` },
                signal: AbortSignal.timeout(5000)
              }
            );
            if (!r.ok) return null;
            const d = (await r.json()) as {
              id: string;
              snippet?: string;
              payload?: { headers?: Array<{ name: string; value: string }> };
            };
            const hdrs = d.payload?.headers ?? [];
            const find = (k: string) => hdrs.find((h) => h.name.toLowerCase() === k)?.value ?? "";
            return {
              id: d.id,
              from: find("from"),
              subject: find("subject") || "(No Subject)",
              date: find("date"),
              snippet: d.snippet ?? ""
            };
          })
        );
        gmailMessages = headers
          .map((h) => (h.status === "fulfilled" ? h.value : null))
          .filter((v): v is NonNullable<typeof v> => Boolean(v));
      }
    }

    let githubItems: Array<{
      number: number;
      title: string;
      isPr: boolean;
      state: string;
      updatedAt: string;
      url: string;
    }> = [];
    const defaultRepo = config.allowedGithubRepos[0] || "";
    if (config.githubToken && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(defaultRepo)) {
      try {
        const ghRes = await fetch(
          `https://api.github.com/repos/${defaultRepo}/issues?state=open&per_page=6`,
          {
            headers: {
              Authorization: `Bearer ${config.githubToken}`,
              Accept: "application/vnd.github+json",
              "User-Agent": "personal-ai-bot-v2"
            },
            signal: AbortSignal.timeout(5000)
          }
        );
        if (ghRes.ok) {
          const rows = (await ghRes.json()) as Array<{
            number: number;
            title: string;
            state: string;
            updated_at: string;
            html_url: string;
            pull_request?: unknown;
          }>;
          githubItems = rows.map((r) => ({
            number: r.number,
            title: r.title,
            isPr: Boolean(r.pull_request),
            state: r.state,
            updatedAt: r.updated_at,
            url: r.html_url
          }));
        }
      } catch {
        // leave empty on network failure
      }
    }

    const workspaceFiles = listWorkspaceTree(config.workspaceDir)
      .filter((e) => e.kind === "file")
      .slice(0, 8);

    res.json({
      googleConnected: Boolean(googleToken),
      googleError,
      calendarEvents,
      gmailMessages,
      githubConfigured: Boolean(config.githubToken),
      githubRepo: defaultRepo,
      githubItems,
      approvals: queue.listPending(),
      jobs: db.listScheduledJobs(),
      recentRuns: db.listWorkflowRuns(8),
      recentEpisodic: db.listEpisodicMemory(6),
      workspaceFiles,
      workingTurn: memory.getWorkingTurn()
    });
  });

  return router;
}
