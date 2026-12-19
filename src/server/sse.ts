import crypto from "node:crypto";
import type { Response } from "express";
import type { ServerEvent } from "../shared/types.ts";

interface StreamTicket {
  deviceLabel: string;
  expiresAt: number;
}

export class SseHub {
  private readonly clients = new Set<Response>();
  private readonly tickets = new Map<string, StreamTicket>();

  /**
   * Issues a short-lived (30s), single-use SSE stream ticket for an authenticated session
   * so the EventSource URL never carries the long-lived Bearer session token.
   */
  issueTicket(deviceLabel: string): string {
    const now = Date.now();
    for (const [k, v] of this.tickets.entries()) {
      if (v.expiresAt <= now) this.tickets.delete(k);
    }
    const ticket = crypto.randomBytes(24).toString("base64url");
    this.tickets.set(ticket, { deviceLabel, expiresAt: now + 30_000 });
    return ticket;
  }

  consumeTicket(ticket: string | undefined): StreamTicket | null {
    if (!ticket) return null;
    const entry = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!entry || Date.now() > entry.expiresAt) return null;
    return entry;
  }

  addClient(res: Response): void {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(`event: status\ndata: ${JSON.stringify({ connected: true })}\n\n`);
    this.clients.add(res);

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, 25_000);

    res.on("close", () => {
      clearInterval(keepAlive);
      this.clients.delete(res);
    });
  }

  broadcast(event: ServerEvent): void {
    const chunk = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const client of this.clients) {
      if (!client.writableEnded) {
        client.write(chunk);
      }
    }
  }
}
