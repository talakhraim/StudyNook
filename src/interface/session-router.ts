/*
GET /sessions. Every route on this router requires a bearer token.
The handler reads the query, asks the service for upcoming sessions, and writes the list.
*/

import express, { type Request, type Response } from "express";
import type { StudyNookService } from "../service/studynook.js";
import { requireCaller } from "./caller.js";
import { sendError } from "./http.js";

// Creates a router for the session endpoints.
export function createSessionRouter(studynook: StudyNookService, jwtSecret: string): express.Router {
  const router = express.Router();
  router.use(requireCaller(jwtSecret));
  router.get("/", (request, response) => {
    void listSessions(studynook, request, response); // List sessions based on the query parameters.
  });
  return router;
}

// Lists sessions based on the query parameters.
async function listSessions(
  studynook: StudyNookService,
  request: Request,
  response: Response,
): Promise<void> {
  const query = readSessionQuery(request.query);
  if (typeof query === "string") {
    sendError(response, 422, "VALIDATION_FAILED", query);
    return;
  }

  const listed = await studynook.listSessions({ now: new Date(), ...query });
  if (!listed.ok) {
    sendError(response, 422, "VALIDATION_FAILED", listed.message);
    return;
  }
  response.status(200).json({ items: listed.value });
}

// Reads the query parameters and returns them as an object.
function readSessionQuery(query: Request["query"]): { course?: string; open?: boolean } | string {
  const { course, open } = query;
  if (course !== undefined && typeof course !== "string") {
    return "Course must be a single course code.";
  }
  if (open !== undefined && open !== "true" && open !== "false") {
    return "Open must be true or false.";
  }
  return {
    course,
    open: open === "true",
  };
}
