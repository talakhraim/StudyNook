/*
POST /auth/token. This router is public.
It reads the email and password, asks the service to check them, and writes the token.
*/

import express, { type Request, type Response } from "express";
import type { StudyNookService } from "../service/studynook.js";
import { sendError } from "./http.js";

// Creates a router for the auth endpoints.
export function createAuthRouter(studynook: StudyNookService, jwtSecret: string): express.Router {
  const router = express.Router();
  // Returning the promise lets Express 5 catch a failure (e.g. the database is down)
  // and pass it to the error handler, instead of crashing the process.
  router.post("/token", (request, response) => createToken(studynook, jwtSecret, request, response));
  return router;
}

// Creates a token for a user with the given email and password.
async function createToken(
  studynook: StudyNookService,
  jwtSecret: string,
  request: Request,
  response: Response,
): Promise<void> {
  const body = readTokenRequest(request.body); // Read the email and password from the request body.
  if (typeof body === "string") {
    sendError(response, 422, "VALIDATION_FAILED", body);
    return;
  }

  const loggedIn = await studynook.login(body.email, body.password, jwtSecret);
  if (!loggedIn.ok) {
    sendError(response, 401, "INVALID_CREDENTIALS", loggedIn.message);
    return;
  }

  response.status(200).json(loggedIn.value);
}

// ---Helper Functions----------------------------------------------------------------------

// Reads the email and password from the request body and returns them as an object.
function readTokenRequest(body: unknown): { email: string; password: string } | string {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return "Email and password are required.";
  }
  const record = body as Record<string, unknown>;
  const unknownField = Object.keys(record).find((key) => key !== "email" && key !== "password");
  if (unknownField !== undefined) {
    return "Request body has an unknown field.";
  }
  if (typeof record.email !== "string" || typeof record.password !== "string") {
    return "Email and password are required.";
  }
  if (record.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) {
    return "Email must be a valid email address.";
  }
  if (record.password.length < 1 || record.password.length > 200) {
    return "Password must be 1 to 200 characters.";
  }
  return { email: record.email, password: record.password };
}
