import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { AuthedRequest } from "../context.ts";
import type { AgentDatabase } from "../db/sqlite.ts";

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function extractBearer(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  return undefined;
}

export function createRequireAuth(db: AgentDatabase) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    const session = db.validateSession(token);
    if (!session) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    req.sessionDeviceLabel = session.deviceLabel;
    next();
  };
}
