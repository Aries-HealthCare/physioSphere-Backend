import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";

export function correlationIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const inbound = req.header("x-request-id");
  const cleanInbound =
    inbound && /^[a-zA-Z0-9_-]{8,64}$/.test(inbound.trim())
      ? inbound.trim()
      : null;

  const requestId = cleanInbound ?? crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
}
