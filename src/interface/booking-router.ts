/*
DELETE /bookings/{bookingId} and GET /me/bookings.
Both routes require a bearer token. Each handler reads the request, calls one
service method, and writes the response. The service checks that the caller
is a student and that the booking is theirs.
*/

import express, { type Request, type Response } from "express";
import type { StudyNookService } from "../service/studynook.js";
import type { AccessCaller } from "../service/tokens.js";
import { requireCaller } from "./caller.js";
import { sendError, sendFailure } from "./http.js";

// Booking ids are Postgres `integer` columns, so a larger id cannot exist.
const largestId = 2147483647;

// Creates a router for the booking endpoints. It is mounted at the root, so the
// token check is on each route rather than on the whole router.
export function createBookingRouter(studynook: StudyNookService, jwtSecret: string): express.Router {
  const router = express.Router();
  const caller = requireCaller(jwtSecret);
  router.delete("/bookings/:bookingId", caller, (request, response) => cancelBooking(studynook, request, response)); // Cancel your own booking (students only).
  router.get("/me/bookings", caller, (_request, response) => listMyBookings(studynook, response)); // List your own bookings (students only).
  return router;
}

// Cancels one of the calling student's bookings.
async function cancelBooking(studynook: StudyNookService, request: Request, response: Response): Promise<void> {
  const bookingId = Number(request.params.bookingId);
  if (!Number.isInteger(bookingId) || bookingId < 1) {
    sendError(response, 422, "VALIDATION_FAILED", "bookingId must be a whole number from 1.");
    return;
  }
  // The contract allows any whole number here. One this large cannot exist, and
  // asking the database for it would fail with a 500, so it is simply not found.
  if (bookingId > largestId) {
    sendError(response, 404, "BOOKING_NOT_FOUND", "Booking not found.");
    return;
  }
  const caller = response.locals.caller as AccessCaller;
  const cancelled = await studynook.cancelBooking(caller, bookingId);
  if (!cancelled.ok) {
    sendFailure(response, cancelled);
    return;
  }
  response.status(200).json(cancelled.value);
}

// Lists the calling student's own bookings.
async function listMyBookings(studynook: StudyNookService, response: Response): Promise<void> {
  const caller = response.locals.caller as AccessCaller;
  const listed = await studynook.listMyBookings(caller);
  if (!listed.ok) {
    sendFailure(response, listed);
    return;
  }
  response.status(200).json({ items: listed.value });
}
