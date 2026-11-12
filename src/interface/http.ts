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

// How each failure code from the service maps to the contract's status and code.
// Rule failures not listed here (INVALID_COURSE, INVALID_TIME, SESSION_ALREADY_STARTED, ...)
// are a bad request: 422 VALIDATION_FAILED, with the rule's own message.
const failureStatus: Record<string, { status: number; code: string }> = {
  UNKNOWN_CALLER: { status: 401, code: "UNAUTHENTICATED" },
  FORBIDDEN: { status: 403, code: "FORBIDDEN" },
  SESSION_NOT_FOUND: { status: 404, code: "SESSION_NOT_FOUND" },
  SESSION_FULL: { status: 409, code: "SESSION_FULL" },
  ALREADY_BOOKED: { status: 409, code: "ALREADY_BOOKED" },
};

// Sends a failed Outcome from the service as an HTTP error.
export function sendFailure(response: Response, failure: { code: string; message: string }): void {
  const mapped = failureStatus[failure.code] ?? { status: 422, code: "VALIDATION_FAILED" };
  sendError(response, mapped.status, mapped.code, failure.message);
}
