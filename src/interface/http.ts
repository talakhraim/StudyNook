/*
Shared HTTP translation: the correlation id and the error body.
*/

import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";

// Assigns a correlation id to the response.
export function assignCorrelationId(request: Request, response: Response): void {
  const sent = request.header("x-request-id");
  const correlationId = sent && sent.length > 0 && sent.length <= 100 ? sent : randomUUID();
  response.setHeader("X-Request-ID", correlationId);
}

// Sends an error response with the correlation id.
export function sendError(response: Response, status: number, code: string, message: string): void {
  const correlationId = String(response.getHeader("X-Request-ID") ?? "");
  response.status(status).json({
    error: { code, message, correlationId },
  });
}
