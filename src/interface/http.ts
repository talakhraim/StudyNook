/*
Handling the errror responses from the service and sending them to the client though the oogs
*/

import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

// Assigns a correlation id on every request.
export function assignCorrelationId(request: Request, response: Response): void {
  const sent = request.header("x-request-id");
  const correlationId = sent && sent.length > 0 && sent.length <= 100 ? sent : randomUUID();
  response.setHeader("X-Request-ID", correlationId);
}

// This function is used to log the request to the console.
export function logRequest(request: Request, response: Response, next: NextFunction): void {
  const started = Date.now();
  response.on("finish", () => {
    console.log(
      JSON.stringify({
        message: "request",
        correlationId: response.getHeader("X-Request-ID"),
        method: request.method,
        path: request.originalUrl.split("?")[0],
        status: response.statusCode,
        durationMs: Date.now() - started,
      }),
    );
  });
  next();
}

// Sends an error response with the correlation id
export function sendError(response: Response, status: number, code: string, message: string): void {
  const correlationId = String(response.getHeader("X-Request-ID") ?? "");
  response.status(status).json({
    error: { code, message, correlationId },
  });
}

// This is a record of the failure codes from the service and the corresponding HTTP status code and code.
const failureStatus: Record<string, { status: number; code: string }> = {
  UNKNOWN_CALLER: { status: 401, code: "UNAUTHENTICATED" },
  FORBIDDEN: { status: 403, code: "FORBIDDEN" },
  SESSION_NOT_FOUND: { status: 404, code: "SESSION_NOT_FOUND" },
  SESSION_FULL: { status: 409, code: "SESSION_FULL" },
  ALREADY_BOOKED: { status: 409, code: "ALREADY_BOOKED" },
};

// Sends a failed Outcome from the service as an HTTP error by mapping the failure code to the corresponding HTTP status code and code.
export function sendFailure(response: Response, failure: { code: string; message: string }): void {
  const mapped = failureStatus[failure.code] ?? { status: 422, code: "VALIDATION_FAILED" };
  sendError(response, mapped.status, mapped.code, failure.message);
}
