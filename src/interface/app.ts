/*
This code creates an Express application.
It mounts the public login router and the protected session router.
A handler calls a service method and writes the HTTP response.
*/

import express, { type NextFunction, type Request, type Response } from "express";
import type { StudyNookService } from "../service/studynook.js";
import { createAuthRouter } from "./auth-router.js";
import { assignCorrelationId, sendError } from "./http.js";
import { createSessionRouter } from "./session-router.js";

export type AppOptions = {
  jwtSecret: string;
};

export function createApp(studynook: StudyNookService, options: AppOptions): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  app.use((request, response, next) => {
    assignCorrelationId(request, response);
    next(); // Call the next middleware function.
  });

  app.get("/", (_request, response) => {
    response.status(200).json({ service: "studynook" });
  });

  app.use("/auth", createAuthRouter(studynook, options.jwtSecret)); // Mount the auth router.
  
  app.use("/sessions", createSessionRouter(studynook, options.jwtSecret)); // Mount the session router.

  app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (error instanceof SyntaxError) {
      sendError(response, 422, "VALIDATION_FAILED", "Request body must be JSON.");
      return;
    }
    next(error);
  });

  return app;
}
