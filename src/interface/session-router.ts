/*
GET /sessions, POST /sessions and POST /sessions/{sessionId}/bookings.
Every route on this router requires a bearer token.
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
  router.post("/:sessionId/bookings", (request, response) => bookSeat(studynook, request, response)); // Book a seat (students only).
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

// Reads a NewSession body. Only the contract fields are allowed, so a caller
// cannot slip in a tutorId or role. The domain checks the values themselves.
function readNewSession(
  body: unknown,
):
  | { course: string; topic: string; startsAt: Date; endsAt: Date; capacity: number; meetingUrl: string | null }
  | string {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return "Request body must be a session object.";
  }
  const record = body as Record<string, unknown>;
  const allowed = ["course", "topic", "startsAt", "endsAt", "capacity", "meetingUrl"];
  const unknownField = Object.keys(record).find((key) => !allowed.includes(key));
  if (unknownField) {
    return `Request body has an unknown field: ${unknownField}.`;
  }
  const { course, topic, startsAt, endsAt, capacity, meetingUrl } = record;
  if (typeof course !== "string" || typeof topic !== "string") {
    return "course and topic are required strings.";
  }
  if (typeof startsAt !== "string" || typeof endsAt !== "string") {
    return "startsAt and endsAt are required date-time strings.";
  }
  if (typeof capacity !== "number") {
    return "capacity is a required number.";
  }
  // Optional since v1.1. Leaving it out means the session has no link.
  if (meetingUrl !== undefined && typeof meetingUrl !== "string") {
    return "meetingUrl must be a string when given.";
  }
  return {
    course,
    topic,
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
    capacity,
    meetingUrl: meetingUrl ?? null,
  };
}

// Books one seat for the calling student.
async function bookSeat(studynook: StudyNookService, request: Request, response: Response): Promise<void> {
  const sessionId = Number(request.params.sessionId);
  // Session ids are Postgres `integer` columns, so anything above 2147483647 cannot exist.
  // Without this check, the database rejects the query and the caller gets a 500.
  if (!Number.isInteger(sessionId) || sessionId < 1 || sessionId > 2147483647) {
    sendError(response, 422, "VALIDATION_FAILED", "sessionId must be a whole number from 1 to 2147483647.");
    return;
  }
  const note = readBookingNote(request.body);
  if (typeof note === "object" && note !== null) {
    sendError(response, 422, "VALIDATION_FAILED", note.error);
    return;
  }

  const caller = response.locals.caller as AccessCaller;
  const correlationId = String(response.getHeader("X-Request-ID") ?? "");
  const booked = await studynook.bookSeat(caller, sessionId, note, correlationId);
  if (!booked.ok) {
    sendFailure(response, booked);
    return;
  }
  response.status(201).json(booked.value);
}

// Reads the optional NewBooking body. The only allowed field is `note`, so a caller
// cannot book on behalf of someone else by sending a studentId.
function readBookingNote(body: unknown): string | null | { error: string } {
  if (body === undefined || body === null) {
    return null;
  }
  if (typeof body !== "object" || Array.isArray(body)) {
    return { error: "Request body must be an object." };
  }
  const record = body as Record<string, unknown>;
  const unknownField = Object.keys(record).find((key) => key !== "note");
  if (unknownField) {
    return { error: `Request body has an unknown field: ${unknownField}.` };
  }
  if (record.note === undefined || record.note === null) {
    return null;
  }
  if (typeof record.note !== "string") {
    return { error: "note must be a string." };
  }
  return record.note;
}
