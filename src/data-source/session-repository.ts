/*
Loads and saves sessions as Session objects.
Seats are not stored. The bookings come back with the session, and the session counts them.
*/

import type { Knex } from "knex";
import { Booking, type BookingStatus } from "../domain/booking.js";
import type { ScheduledSession, SessionRepository } from "../domain/repositories.js";
import { Session } from "../domain/session.js";

// --- Row shapes --------------------------------------------------------------

// The shape of a sessions row, as Knex returns it.
type SessionRow = {
  id: number;
  tutor_id: number;
  course: string;
  topic: string;
  starts_at: Date | string;
  ends_at: Date | string;
  capacity: number;
  created_at: Date | string;
};

// The shape of a bookings row, as Knex returns it.
type BookingRow = {
  id: number;
  session_id: number;
  student_id: number;
  status: string;
  note: string | null;
  created_at: Date | string;
  cancelled_at: Date | string | null;
};

// The shape of a users row, as Knex returns it.
type TutorRow = {
  id: number;
  name: string;
};

// --- Queries -----------------------------------------------------------------

export class KnexSessionRepository implements SessionRepository {
  constructor(private readonly database: Knex) {}

  /**
   * Loads sessions that start after `now`, soonest first. An optional course
   * code narrows the query. Each session comes back with its bookings.
   * This is a transformation from a SessionRow to a ScheduledSession object.
   * This is a transformation from a BookingRow to a Booking object.
   */
  async listUpcoming(now: Date, course?: string): Promise<ScheduledSession[]> {
    const query = this.database<SessionRow>("sessions").where("starts_at", ">", now).orderBy("starts_at", "asc");
    if (course !== undefined) {
      query.andWhere("course", course);
    }
    const sessionRows = await query;
    if (sessionRows.length === 0) {
      return [];
    }

    const sessionIds = sessionRows.map((row) => row.id);
    const tutorIds = [...new Set(sessionRows.map((row) => row.tutor_id))];
    const bookingRows = await this.database<BookingRow>("bookings").whereIn("session_id", sessionIds);
    const tutorRows = await this.database<TutorRow>("users").whereIn("id", tutorIds).select("id", "name");
    const tutorNames = new Map(tutorRows.map((row) => [row.id, row.name]));
    const bookingsBySession = new Map<number, Booking[]>();
    for (const row of bookingRows) {
      const bookings = bookingsBySession.get(row.session_id) ?? [];
      bookings.push(toBooking(row)); // Form a booking object from a row in the database.
      bookingsBySession.set(row.session_id, bookings);
    }

    return sessionRows.map((row) => ({
      session: toSession(row, bookingsBySession.get(row.id) ?? []), // Form a session object from a row in the database.
      tutorName: tutorNames.get(row.tutor_id) ?? "",
    }));
  }

  /**
   * Inserts the session and returns it with the id Postgres assigned.
   * The new session has no bookings.
   * This is a transformation from a Session object to a SessionRow.
   */
  async insert(session: Session): Promise<Session> {
    const [row] = await this.database("sessions")
      .insert({
        tutor_id: session.tutorId,
        course: session.course,
        topic: session.topic,
        starts_at: session.startsAt,
        ends_at: session.endsAt,
        capacity: session.capacity,
      })
      .returning<SessionRow[]>([
        "id",
        "tutor_id",
        "course",
        "topic",
        "starts_at",
        "ends_at",
        "capacity",
        "created_at",
      ]);
    if (!row) {
      throw new Error("The session insert did not return a row.");
    }
    return toSession(row, []); // Form a session object from a row in the database.
  }
}

// --- Row mapping -------------------------------------------------------------

// Form a session object pulled from a row in the database.
function toSession(row: SessionRow, bookings: Booking[]): Session {
  return Session.restore(
    row.id,
    row.tutor_id,
    row.course,
    row.topic,
    asDate(row.starts_at),
    asDate(row.ends_at),
    Number(row.capacity),
    asDate(row.created_at),
    bookings,
  );
}

// Form a booking object pulled from a row in the database.
function toBooking(row: BookingRow): Booking {
  return Booking.restore(
    row.id,
    row.session_id,
    row.student_id,
    bookingStatus(row.status),
    row.note,
    asDate(row.created_at),
    row.cancelled_at === null ? null : asDate(row.cancelled_at),
  );
}

// --- Helpers -----------------------------------------------------------------

// Convert a string status to a BookingStatus enum.
function bookingStatus(value: string): BookingStatus {
  if (value === "CONFIRMED" || value === "CANCELLED") {
    return value;
  }
  throw new Error(`Unknown booking status ${value}.`);
}

// Convert a date or string to a Date object.
function asDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Cannot read date ${String(value)}.`);
  }
  return date;
}
