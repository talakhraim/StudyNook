/*
Handling the errror responses from the service and sending them to the client though the oogs
*/

import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { errorDocument } from "../service/outcome.js";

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

// Sends a failed Outcome from the service as an HTTP error.
export function sendFailure(response: Response, failure: { code: string; message: string }): void {
  const document = errorDocument(failure.code, failure.message, String(response.getHeader("X-Request-ID") ?? ""));
  response.status(document.status).json(document.body);
}
