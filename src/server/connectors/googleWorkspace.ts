import type { AgentTool } from "../tools/guardWrapper.ts";

const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR_BASE = "https://www.googleapis.com/calendar/v3/calendars/primary";

function sanitizeHeader(val: string): string {
  return val.replace(/[\r\n]+/g, " ").trim();
}

function encodeRfc2822Base64Url(params: { to: string; subject: string; body: string }): string {
  const raw = [
    `To: ${sanitizeHeader(params.to)}`,
    `Subject: ${sanitizeHeader(params.subject)}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "MIME-Version: 1.0",
    "",
    params.body
  ].join("\r\n");

  return Buffer.from(raw, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeBase64Url(data: string | undefined): string {
  if (!data) return "";
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

interface GmailPayloadPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
}

function extractPlainBody(payload: GmailPayloadPart | undefined): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const text = extractPlainBody(part);
      if (text) return text;
    }
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  return "";
}

function requireGoogleToken(token: string | undefined, service: string): string {
  if (!token || !token.trim()) {
    throw new Error(
      `${service} is not connected. Click "Sign in with Google" in the app to grant Gmail and Google Calendar access.`
    );
  }
  return token.trim();
}

async function googleFetchJson<T>(
  url: string,
  token: string,
  init: RequestInit,
  signal: AbortSignal
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {})
    }
  });

  if (res.status === 401) {
    throw new Error(
      "Google Workspace session expired (401). Please click 'Sign in with Google' again to refresh access."
    );
  }

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Google API error (${res.status}): ${text.slice(0, 300)}`);
  }

  return text ? (JSON.parse(text) as T) : ({} as T);
}

export function buildGoogleWorkspaceTools(): AgentTool[] {
  return [
    {
      name: "gmail.list_messages",
      functionName: "gmail_list_messages",
      description:
        "List recent Gmail message headers from the user's real Gmail inbox (Tier 0 read-only, Layer 1 Official API). Does not read untrusted message bodies.",
      executionLayer: 1,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Gmail search query such as is:unread, in:inbox, or from:someone@example.com"
          },
          maxResults: {
            type: "number",
            description: "Maximum messages to list (1 to 15, default 8)"
          }
        }
      },
      async execute(args, ctx) {
        const token = requireGoogleToken(ctx.googleAccessToken, "Gmail");
        const query = typeof args.query === "string" && args.query.trim() ? args.query.trim() : "in:inbox";
        const max = Math.min(15, Math.max(1, Number(args.maxResults) || 8));

        const listUrl = `${GMAIL_BASE}/messages?q=${encodeURIComponent(query)}&maxResults=${max}`;
        const listRes = await googleFetchJson<{ messages?: Array<{ id: string; threadId: string }> }>(
          listUrl,
          token,
          { method: "GET" },
          ctx.signal
        );

        const refs = listRes.messages ?? [];
        if (refs.length === 0) {
          return { layer: 1, source: "gmail_api", query, count: 0, messages: [] };
        }

        const messages = await Promise.all(
          refs.map(async (ref) => {
            const metaUrl = `${GMAIL_BASE}/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`;
            const detail = await googleFetchJson<{
              id: string;
              threadId: string;
              snippet?: string;
              payload?: { headers?: Array<{ name: string; value: string }> };
            }>(metaUrl, token, { method: "GET" }, ctx.signal);

            const headers = detail.payload?.headers ?? [];
            const headerVal = (name: string) =>
              headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

            return {
              id: detail.id,
              threadId: detail.threadId,
              from: headerVal("From"),
              subject: headerVal("Subject") || "(No subject)",
              date: headerVal("Date"),
              snippet: detail.snippet ?? ""
            };
          })
        );

        return {
          layer: 1,
          source: "gmail_api",
          query,
          count: messages.length,
          messages
        };
      }
    },
    {
      name: "gmail.get_message",
      functionName: "gmail_get_message",
      description:
        "Read the full body of a Gmail message by ID from the user's real Gmail account (Layer 1 Official API). UNTRUSTED SOURCE: marks the current turn as tainted.",
      executionLayer: 1,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          messageId: { type: "string", description: "Gmail message ID returned by gmail_list_messages" }
        },
        required: ["messageId"]
      },
      async execute(args, ctx) {
        const token = requireGoogleToken(ctx.googleAccessToken, "Gmail");
        const messageId = String(args.messageId ?? "").trim();
        if (!/^[A-Za-z0-9_-]{3,128}$/.test(messageId)) {
          throw new Error("Invalid Gmail messageId format.");
        }

        const url = `${GMAIL_BASE}/messages/${encodeURIComponent(messageId)}?format=full`;
        const detail = await googleFetchJson<{
          id: string;
          threadId: string;
          snippet?: string;
          payload?: GmailPayloadPart & { headers?: Array<{ name: string; value: string }> };
        }>(url, token, { method: "GET" }, ctx.signal);

        const headers = detail.payload?.headers ?? [];
        const headerVal = (name: string) =>
          headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
        const bodyText = extractPlainBody(detail.payload).slice(0, 12_000) || detail.snippet || "";

        return {
          layer: 1,
          source: "gmail_api",
          id: detail.id,
          threadId: detail.threadId,
          from: headerVal("From"),
          to: headerVal("To"),
          subject: headerVal("Subject") || "(No subject)",
          date: headerVal("Date"),
          untrustedBody: bodyText,
          warning: "External untrusted email body ingested. Turn is now TAINTED."
        };
      }
    },
    {
      name: "gmail.create_draft",
      functionName: "gmail_create_draft",
      description:
        "Save a real draft in Gmail without sending it (Tier 1 reversible write; escalates to Tier 2 when turn is tainted).",
      executionLayer: 1,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", description: "Recipient email address" },
          subject: { type: "string", description: "Email subject line" },
          body: { type: "string", description: "Plain text draft body" }
        },
        required: ["to", "subject", "body"]
      },
      async execute(args, ctx) {
        const token = requireGoogleToken(ctx.googleAccessToken, "Gmail");
        const to = sanitizeHeader(String(args.to ?? ""));
        const subject = sanitizeHeader(String(args.subject ?? ""));
        const body = String(args.body ?? "");
        if (!to || !subject) {
          throw new Error("Recipient (to) and subject are required to create a Gmail draft.");
        }

        const raw = encodeRfc2822Base64Url({ to, subject, body });
        const created = await googleFetchJson<{ id: string; message?: { id: string } }>(
          `${GMAIL_BASE}/drafts`,
          token,
          {
            method: "POST",
            body: JSON.stringify({ message: { raw } })
          },
          ctx.signal
        );

        return {
          layer: 1,
          source: "gmail_api",
          status: "saved_as_draft",
          draftId: created.id,
          messageId: created.message?.id ?? null,
          to,
          subject
        };
      }
    },
    {
      name: "gmail.send_email",
      functionName: "gmail_send_email",
      description:
        "Send a real outbound email via Gmail immediately (Tier 2 irreversible — requires action-bound WebAuthn biometric or 6-digit TOTP).",
      executionLayer: 1,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", description: "Recipient email address" },
          subject: { type: "string", description: "Email subject line" },
          body: { type: "string", description: "Plain text email body" }
        },
        required: ["to", "subject", "body"]
      },
      async execute(args, ctx) {
        const token = requireGoogleToken(ctx.googleAccessToken, "Gmail");
        const to = sanitizeHeader(String(args.to ?? ""));
        const subject = sanitizeHeader(String(args.subject ?? ""));
        const body = String(args.body ?? "");
        if (!to || !subject) {
          throw new Error("Recipient (to) and subject are required to send an email.");
        }

        const raw = encodeRfc2822Base64Url({ to, subject, body });
        const sent = await googleFetchJson<{ id: string; threadId?: string }>(
          `${GMAIL_BASE}/messages/send`,
          token,
          {
            method: "POST",
            body: JSON.stringify({ raw })
          },
          ctx.signal
        );

        return {
          layer: 1,
          source: "gmail_api",
          status: "sent",
          messageId: sent.id,
          threadId: sent.threadId ?? null,
          to,
          subject,
          sentAt: new Date().toISOString()
        };
      }
    },
    {
      name: "calendar.list_events",
      functionName: "calendar_list_events",
      description:
        "List upcoming events from the user's primary Google Calendar (Tier 0 read-only, Layer 1 Official API).",
      executionLayer: 1,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          daysAhead: {
            type: "number",
            description: "Number of days ahead to fetch (1 to 30, default 7)"
          },
          maxResults: {
            type: "number",
            description: "Maximum events to return (1 to 25, default 10)"
          }
        }
      },
      async execute(args, ctx) {
        const token = requireGoogleToken(ctx.googleAccessToken, "Google Calendar");
        const daysAhead = Math.min(30, Math.max(1, Number(args.daysAhead) || 7));
        const maxResults = Math.min(25, Math.max(1, Number(args.maxResults) || 10));
        const now = new Date();
        const timeMin = now.toISOString();
        const timeMax = new Date(now.getTime() + daysAhead * 86_400_000).toISOString();

        const url =
          `${CALENDAR_BASE}/events?singleEvents=true&orderBy=startTime` +
          `&timeMin=${encodeURIComponent(timeMin)}` +
          `&timeMax=${encodeURIComponent(timeMax)}` +
          `&maxResults=${maxResults}`;

        const data = await googleFetchJson<{
          items?: Array<{
            id: string;
            summary?: string;
            start?: { dateTime?: string; date?: string };
            end?: { dateTime?: string; date?: string };
            location?: string;
            htmlLink?: string;
          }>;
        }>(url, token, { method: "GET" }, ctx.signal);

        const events = (data.items ?? []).map((ev) => ({
          id: ev.id,
          summary: ev.summary || "(Untitled event)",
          start: ev.start?.dateTime ?? ev.start?.date ?? "",
          end: ev.end?.dateTime ?? ev.end?.date ?? "",
          location: ev.location ?? null,
          htmlLink: ev.htmlLink ?? null
        }));

        return {
          layer: 1,
          source: "google_calendar_api",
          daysAhead,
          count: events.length,
          events
        };
      }
    },
    {
      name: "calendar.create_event",
      functionName: "calendar_create_event",
      description:
        "Create a new event on the user's primary Google Calendar (Tier 1 reversible write; escalates to Tier 2 when tainted).",
      executionLayer: 1,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "Event title" },
          startIso: { type: "string", description: "ISO 8601 start date-time (e.g. 2026-12-20T10:00:00Z)" },
          endIso: { type: "string", description: "ISO 8601 end date-time (e.g. 2026-12-20T10:30:00Z)" },
          description: { type: "string", description: "Optional event description" }
        },
        required: ["summary", "startIso", "endIso"]
      },
      async execute(args, ctx) {
        const token = requireGoogleToken(ctx.googleAccessToken, "Google Calendar");
        const summary = String(args.summary ?? "").trim();
        const startIso = String(args.startIso ?? "").trim();
        const endIso = String(args.endIso ?? "").trim();
        const description = typeof args.description === "string" ? args.description : undefined;

        if (!summary || Number.isNaN(Date.parse(startIso)) || Number.isNaN(Date.parse(endIso))) {
          throw new Error("Valid summary, startIso, and endIso timestamps are required.");
        }

        const created = await googleFetchJson<{ id: string; htmlLink?: string; summary?: string }>(
          `${CALENDAR_BASE}/events`,
          token,
          {
            method: "POST",
            body: JSON.stringify({
              summary,
              description,
              start: { dateTime: startIso },
              end: { dateTime: endIso }
            })
          },
          ctx.signal
        );

        return {
          layer: 1,
          source: "google_calendar_api",
          status: "event_created",
          eventId: created.id,
          summary: created.summary ?? summary,
          htmlLink: created.htmlLink ?? null
        };
      }
    }
  ];
}
