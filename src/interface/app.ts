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
  const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const spec = parse(readFileSync(join(projectRoot, "openapi.yaml"), "utf8")) as Record<string, unknown>;
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: "StudyNook" }));

  // The test front end (issue #16): one React page at /ui that calls the API like any client.
  // React's browser files come from node_modules, so the page needs no build step and no internet.
  app.use("/ui/vendor", express.static(join(projectRoot, "node_modules/react/umd")));
  app.use("/ui/vendor", express.static(join(projectRoot, "node_modules/react-dom/umd")));
  app.use("/ui", express.static(join(projectRoot, "ui")));

  // A path the contract has, called with a method it doesn't list (e.g. PUT /sessions),
  // answers 405 with an Allow header. The paths and methods are read from openapi.yaml.
  const contractPaths = readContractPaths(spec);
  app.use((request: Request, response: Response, next: NextFunction) => {
    const allowed = contractPaths.find((path) => path.pattern.test(request.path))?.methods;
    if (!allowed) {
      next();
      return;
    }
    response.setHeader("Allow", allowed.join(", "));
    sendError(response, 405, "METHOD_NOT_ALLOWED", `This path only accepts ${allowed.join(", ")}.`);
  });

  // Any path that no router handled gets the JSON error shape, not Express's HTML page.
  app.use((_request: Request, response: Response) => {
    sendError(response, 404, "NOT_FOUND", "No such operation.");
  });

  // Last stop for errors. Express's body parser and router mark a request they
  // can't read (bad JSON, too large, unknown encoding, a broken % in the URL) with
  // a 4xx status. That is the caller's fault (422).
  // Anything else, such as the database being down, is logged here and answered with a plain 500:
  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const unreadable = unreadableRequest(error);
    if (unreadable !== null) {
      sendError(response, 422, "VALIDATION_FAILED", unreadable);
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

// Each path in the contract as a pattern ({sessionId} matches one path segment),
// with the methods the contract lists for it.
function readContractPaths(spec: Record<string, unknown>): { pattern: RegExp; methods: string[] }[] {
  const httpMethods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
  const paths = (spec.paths ?? {}) as Record<string, Record<string, unknown>>;
  return Object.entries(paths).map(([path, operations]) => ({
    pattern: new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/]+")}$`),
    methods: Object.keys(operations)
      .filter((key) => httpMethods.includes(key))
      .map((method) => method.toUpperCase()),
  }));
}

// The message for a request Express could not read, or null for any other error.
function unreadableRequest(error: unknown): string | null {
  const { status, type } = (error ?? {}) as { status?: unknown; type?: unknown };
  if (typeof status !== "number" || status < 400 || status > 499) {
    return null;
  }
  if (type === "entity.too.large") {
    return "Request body must be 16kb or less.";
  }
  if (type === "entity.parse.failed") {
    return "Request body must be JSON.";
  }
  if (type === "encoding.unsupported" || type === "charset.unsupported") {
    return "Request body encoding is not supported.";
  }
  return "The request could not be read.";
}

// True if any key or text value in the parsed body holds the actual NULL character.
// The six typed characters "\u0000" are ordinary text and pass.
// It walks the body with a list instead of calling itself, so a deeply nested
// body can't run out of stack.
function containsNullCharacter(body: unknown): boolean {
  const pending: unknown[] = [body];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (value.includes("\u0000")) {
        return true;
      }
    } else if (Array.isArray(value)) {
      pending.push(...value);
    } else if (value !== null && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) {
        if (key.includes("\u0000")) {
          return true;
        }
        pending.push(inner);
      }
    }
  }
  return false;
}
