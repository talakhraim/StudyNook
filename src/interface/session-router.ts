/*
GET /sessions and POST /sessions. Every route on this router requires a bearer token.
Each handler reads the request, calls one service method, and writes the response.
The caller (id and role) comes from the verified token in response.locals.caller.
*/

import express, { type Request, type Response } from "express";
import type { StudyNookService } from "../service/studynook.js";
import { requireCaller } from "./caller.js";
import { sendError, sendFailure } from "./http.js";
import type { AccessCaller } from "../service/tokens.js";

// Creates a router for the session endpoints.
export function createSessionRouter(studynook: StudyNookService, jwtSecret: string): express.Router {
  const router = express.Router();
  router.use(requireCaller(jwtSecret));
  router.get("/", (request, response) => listSessions(studynook, request, response)); // List sessions based on the query parameters.
  router.post("/", (request, response) => publishSession(studynook, request, response)); // Publish a session (tutors only).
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

// Publishes a session for the calling tutor.
async function publishSession(
  studynook: StudyNookService,
  request: Request,
  response: Response,
): Promise<void> {
  const input = readNewSession(request.body);
  if (typeof input === "string") {
    sendError(response, 422, "VALIDATION_FAILED", input);
    return;
  }

  const caller = response.locals.caller as AccessCaller;
  const published = await studynook.publishSession(caller, input);
  if (!published.ok) {
    sendFailure(response, published);
    return;
  }
  response.setHeader("Location", `/sessions/${published.value.id}/roster`);
  response.status(201).json(published.value);
}

// Reads a NewSession body. Only the five contract fields are allowed, so a caller
// cannot slip in a tutorId or role. The domain checks the values themselves.
function readNewSession(
  body: unknown,
): { course: string; topic: string; startsAt: Date; endsAt: Date; capacity: number } | string {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return "Request body must be a session object.";
  }
  const record = body as Record<string, unknown>;
  const allowed = ["course", "topic", "startsAt", "endsAt", "capacity"];
  const unknownField = Object.keys(record).find((key) => !allowed.includes(key));
  if (unknownField) {
    return `Request body has an unknown field: ${unknownField}.`;
  }
  const { course, topic, startsAt, endsAt, capacity } = record;
  if (typeof course !== "string" || typeof topic !== "string") {
    return "course and topic are required strings.";
  }
  if (typeof startsAt !== "string" || typeof endsAt !== "string") {
    return "startsAt and endsAt are required date-time strings.";
  }
  if (typeof capacity !== "number") {
    return "capacity is a required number.";
  }
  return { course, topic, startsAt: new Date(startsAt), endsAt: new Date(endsAt), capacity };
}
