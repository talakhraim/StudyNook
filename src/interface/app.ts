/*
This code creates an Express application.
It mounts the public login router and the protected session and booking routers.
A handler calls a service method and writes the HTTP response.
*/

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import swaggerUi from "swagger-ui-express";
import { parse } from "yaml";
import type { StudyNookService } from "../service/studynook.js";
import { createAuthRouter } from "./auth-router.js";
import { createBookingRouter } from "./booking-router.js";
import { createHealthRouter } from "./health-router.js";
import { assignCorrelationId, logRequest, sendError } from "./http.js";
import { createSessionRouter } from "./session-router.js";

export type AppOptions = {
  jwtSecret: string;
  databaseAcceptsTraffic: () => Promise<boolean>;
};

export function createApp(studynook: StudyNookService, options: AppOptions): express.Express {
  const app = express();
  app.disable("x-powered-by");
  // The correlation id comes first, so even a request with a broken JSON body gets one.
  app.use((request, response, next) => {
    assignCorrelationId(request, response);
    next(); // Call the next middleware function.
  });
  app.use(logRequest);
  app.use(express.json({ limit: "16kb" }));
  // Postgres text cannot hold a NULL character (\u0000), so a body that contains one
  // would fail inside the database and answer 500. Refuse it here as bad input instead.
  app.use((request, response, next) => {
    if (containsNullCharacter(request.body)) {
      sendError(response, 422, "VALIDATION_FAILED", "Text cannot contain a NULL character.");
      return;
    }
    next();
  });

  app.get("/", (_request, response) => {
    response.status(200).json({ service: "studynook" });
  });

  app.use("/auth", createAuthRouter(studynook, options.jwtSecret)); // Mount the auth router.

  app.use("/sessions", createSessionRouter(studynook, options.jwtSecret)); // Mount the session router.

  app.use(createBookingRouter(studynook, options.jwtSecret)); // Mount DELETE /bookings/{id} and GET /me/bookings.

  app.use("/health", createHealthRouter(options.databaseAcceptsTraffic)); // Mount the health checks.

  // Swagger UI reads openapi.yaml and lets a browser send the operations.
  const specPath = join(dirname(fileURLToPath(import.meta.url)), "../../openapi.yaml");
  const spec = parse(readFileSync(specPath, "utf8")) as Record<string, unknown>;
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: "StudyNook" }));

  // Any path that no router handled gets the JSON error shape, not Express's HTML page.
  app.use((_request: Request, response: Response) => {
    sendError(response, 404, "NOT_FOUND", "No such operation.");
  });

  // Last stop for errors. A bad JSON body is the caller's fault (422).
  // If anything else, such as the database being down, is logged here and answered with a plain 500:
  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof SyntaxError) {
      sendError(response, 422, "VALIDATION_FAILED", "Request body must be JSON.");
      return;
    }
    console.error(
      JSON.stringify({
        message: "unhandled error",
        correlationId: response.getHeader("X-Request-ID"),
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    sendError(response, 500, "INTERNAL_ERROR", "Something went wrong. Quote the correlation ID when reporting it.");
  });

  return app;
}

// True if any key or text value in the parsed body holds the actual NULL character.
// The six typed characters "\u0000" are ordinary text and pass.
function containsNullCharacter(value: unknown): boolean {
  if (typeof value === "string") {
    return value.includes("\u0000");
  }
  if (Array.isArray(value)) {
    return value.some(containsNullCharacter);
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).some(([key, inner]) => key.includes("\u0000") || containsNullCharacter(inner));
  }
  return false;
}
