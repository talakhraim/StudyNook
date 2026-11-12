/*
Loads and saves sessions as Session objects.
Seats are not stored. The bookings come back with the session, and the session counts them.
*/

import type { Knex } from "knex";
import { Booking, type BookingStatus } from "../domain/booking.js";
import type { ReservedSeat, ScheduledSession, SessionRepository } from "../domain/repositories.js";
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

  /**
   * THE CONTENDED OPERATION. Takes one seat inside a single transaction:
   *   1. lock the session row  (SELECT ... FOR UPDATE)
   *   2. lock the student row  (SELECT ... FOR UPDATE)
   *   3. load the session's bookings, now that nobody else can change them
   *   4. let the domain decide (Session.book: started? already booked? full?)
   *   5. insert the booking, then commit, which releases both locks
   *
   * Why: if 30 students book the last seats at once, every transaction for this
   * session waits at step 1 until the one ahead of it commits. So each one counts
   * the real number of confirmed bookings and the session can never be overbooked.
   * Lock order is always session, then student. Every transaction that locks both
   * must use this same order, or two of them could wait on each other forever (deadlock).
   */
  async reserveSeat(
    sessionId: number,
    studentId: number,
    book: (session: Session) => Booking,
  ): Promise<ReservedSeat | null> {
    return this.database.transaction(async (trx) => {
      // 1. Lock the session row. Other bookings for this session wait here.
      const sessionRow = await trx<SessionRow>("sessions").where({ id: sessionId }).forUpdate().first();
      if (!sessionRow) {
        return null;
      }

      // 2. Lock the student's row, so one student's bookings also go one at a time.
      await trx("users").where({ id: studentId }).forUpdate().first("id");

      // 3. Load the bookings while both locks are held, so the count is the true count.
      const bookingRows = await trx<BookingRow>("bookings").where({ session_id: sessionId });
      const session = toSession(sessionRow, bookingRows.map(toBooking));

      // 4. The domain rule. A DomainError (e.g. SESSION_FULL) rolls the transaction back.
      const booking = book(session);

      // 5. Save the new booking.
      const [saved] = await trx("bookings")
        .insert({
          session_id: booking.sessionId,
          student_id: booking.studentId,
          status: booking.currentStatus(),
          note: booking.note,
          created_at: booking.createdAt,
        })
        .returning<BookingRow[]>(["id", "session_id", "student_id", "status", "note", "created_at", "cancelled_at"]);
      if (!saved) {
        throw new Error("The booking insert did not return a row.");
      }
      const tutor = await trx<TutorRow>("users").where({ id: sessionRow.tutor_id }).first("id", "name");
      return { booking: toBooking(saved), session, tutorName: tutor?.name ?? "" };
    });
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
