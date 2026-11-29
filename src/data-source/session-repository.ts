/*
Loads and saves sessions as Session objects.
Seats are not stored. The bookings come back with the session, and the session counts them.
*/

import type { Knex } from "knex";
import { Booking, type BookingStatus } from "../domain/booking.js";
import { emailsForBooking, type EmailStatus } from "../domain/outbox.js";
import type {
  BookingDetails,
  IdempotencyClaim,
  ScheduledSession,
  SessionRepository,
  SessionRoster,
  StoredResponse,
  UnitOfWork,
} from "../domain/repositories.js";
import { Session } from "../domain/session.js";

const keyLifetimeMs = 24 * 60 * 60 * 1000;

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
  meeting_url: string | null;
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

type StudentRow = {
  id: number;
  email: string;
  name: string;
};

// The columns of an outbox row that say how a booking's email is doing.
type EmailRow = {
  booking_id: number;
  kind: string;
  status: string;
};

// --- Queries -----------------------------------------------------------------

export class KnexSessionRepository implements SessionRepository {
  constructor(private readonly database: Knex) {}

  /**
   * Loads sessions that start after `now`, soonest first. An optional course
   * code narrows the query. Each session comes back with its bookings.
   * This is a transformation from a SessionRow to a ScheduledSession object.
   * This is a transformation from a BookingRow to a Booking object.
   * GET / sessions - List upcoming sessions
   */
  async listUpcoming(now: Date, course?: string): Promise<ScheduledSession[]> {
    // 1. Query all the sessions that start after `now` from the database with soonest first.
    const query = this.database<SessionRow>("sessions").where("starts_at", ">", now).orderBy("starts_at", "asc");
    if (course !== undefined) {
      query.andWhere("course", course);
    }
    const sessionRows = await query;
    if (sessionRows.length === 0) {
      return [];
    }
    // 2. Get the session IDs and tutor IDs from the session rows.
    const sessionIds = sessionRows.map((row) => row.id);
    const tutorIds = [...new Set(sessionRows.map((row) => row.tutor_id))];
    const bookingRows = await this.database<BookingRow>("bookings").whereIn("session_id", sessionIds);
    const tutorRows = await this.database<TutorRow>("users").whereIn("id", tutorIds).select("id", "name");
    const tutorNames = new Map(tutorRows.map((row) => [row.id, row.name])); // Map of tutor IDs to tutor names for quicker lookup in the next step.
    const bookingsBySession = new Map<number, Booking[]>();
    
    // 3. For each booking row, get the session ID and add the booking to the bookingsBySession map.
    for (const row of bookingRows) {
      const bookings = bookingsBySession.get(row.session_id) ?? [];
      bookings.push(toBooking(row)); 
      bookingsBySession.set(row.session_id, bookings);
    }

    // 4. For each session row, get the session object and tutor name from the bookingsBySession map and return the scheduled session.
    return sessionRows.map((row) => ({
      session: toSession(row, bookingsBySession.get(row.id) ?? []), 
      tutorName: tutorNames.get(row.tutor_id) ?? "",
    }));
  }

  /**
   * Inserts the key, runs `perform`, and stores its response in one transaction.
   * A duplicate key waits for the first transaction, then this one replays that response.
   */
  async once(
    claim: IdempotencyClaim,
    perform: (work: UnitOfWork) => Promise<{ status: number; body: unknown }>,
  ): Promise<StoredResponse | { reused: true }> {
    await forgetExpiredIdempotencyKeys(this.database);
    try {
      const response = await this.database.transaction(async (trx) => {
        await trx("idempotency_keys").insert({
          user_id: claim.userId,
          key: claim.key,
          operation: claim.operation,
          request_hash: claim.requestHash,
        });
        const response = await perform({
          insert: (session) => insertSession(trx, session),
          reserveSeat: (sessionId, studentId, correlationId, book) =>
            reserveSeat(trx, sessionId, studentId, correlationId, book),
        });
        await trx("idempotency_keys").where({ user_id: claim.userId, key: claim.key }).update({
          response_status: response.status,
          response_body: response.body,
        });
        return response;
      });
      return { replayed: false, status: response.status, body: response.body };
    } catch (error) {
      if (!isIdempotencyConflict(error)) {
        throw error;
      }
      const row = await this.database("idempotency_keys")
        .where({ user_id: claim.userId, key: claim.key })
        .first<{ request_hash: string; response_status: number; response_body: unknown }>(
          "request_hash",
          "response_status",
          "response_body",
        );
      if (!row) {
        throw error;
      }
      if (row.request_hash !== claim.requestHash) {
        return { reused: true };
      }
      return { replayed: true, status: Number(row.response_status), body: row.response_body };
    }
  }

  /**
   * Cancels one booking. Only the booking row is locked. Cancelling can only
   * free a seat, so it can never overbook and does not need the session lock.
   * A second cancel of the same booking waits on that lock, then sees the
   * booking already cancelled.
   * DELETE /bookings/{bookingId} - Cancel your own booking
   */
  async cancelBooking(
    bookingId: number,
    change: (booking: Booking, session: Session) => void,
  ): Promise<BookingDetails | null> {
    return this.database.transaction(async (trx) => {
      const row = await trx<BookingRow>("bookings").where({ id: bookingId }).forUpdate().first();
      if (!row) {
        return null;
      }
      const sessionRow = await trx<SessionRow>("sessions").where({ id: row.session_id }).first();
      if (!sessionRow) {
        throw new Error("The booking's session does not exist.");
      }
      const booking = toBooking(row);
      // `change` only needs the session's start time, so its bookings are not loaded.
      change(booking, toSession(sessionRow, []));
      if (booking.currentStatus() !== row.status) {
        await trx("bookings").where({ id: bookingId }).update({
          status: booking.currentStatus(),
          cancelled_at: booking.cancelledAtTime(),
        });
      }
      const [details] = await loadBookingDetails(trx, [booking]);
      return details ?? null;
    });
  }

  /**
   * Every booking the student has, cancelled ones included, soonest session first.
   * GET /me/bookings - List your own bookings
   */
  async listBookingsFor(studentId: number): Promise<BookingDetails[]> {
    const rows = await this.database<BookingRow>("bookings")
      .join("sessions", "sessions.id", "bookings.session_id")
      .where("bookings.student_id", studentId)
      .orderBy([
        { column: "sessions.starts_at", order: "asc" },
        { column: "bookings.id", order: "asc" },
      ])
      .select("bookings.*");
    return loadBookingDetails(this.database, rows.map(toBooking));
  }

  /**
   * The session, its tutor's name, and its confirmed students, earliest booking first.
   * The seat count and the attendee list come from the same bookings query, so they agree.
   * GET /sessions/{sessionId}/roster - See who is booked into your session
   */
  async findRoster(sessionId: number): Promise<SessionRoster | null> {
    const sessionRow = await this.database<SessionRow>("sessions").where({ id: sessionId }).first();
    if (!sessionRow) {
      return null;
    }
    const bookingRows = await this.database<BookingRow>("bookings")
      .where({ session_id: sessionId })
      .orderBy([
        { column: "created_at", order: "asc" },
        { column: "id", order: "asc" },
      ]);
    const bookings = bookingRows.map(toBooking);
    const confirmed = bookings.filter((booking) => booking.currentStatus() === "CONFIRMED");
    const studentRows = await this.database<StudentRow>("users")
      .whereIn("id", confirmed.map((booking) => booking.studentId))
      .select("id", "email", "name");
    const students = new Map(studentRows.map((row) => [row.id, row]));
    const emailRows = await this.database<EmailRow>("outbox")
      .whereIn("booking_id", confirmed.map(savedId))
      .select("booking_id", "kind", "status");
    const tutor = await this.database<TutorRow>("users").where({ id: sessionRow.tutor_id }).first("id", "name");
    return {
      session: toSession(sessionRow, bookings),
      tutorName: tutor?.name ?? "",
      attendees: confirmed.map((booking) => {
        const student = students.get(booking.studentId);
        if (!student) {
          throw new Error(`Student ${booking.studentId} does not exist.`);
        }
        const emails = emailRows.filter((email) => email.booking_id === savedId(booking));
        return {
          booking,
          student: { id: student.id, name: student.name, email: student.email },
          confirmationEmail: emailStatus(emails, "CONFIRMATION"),
          reminderEmail: emailStatus(emails, "REMINDER"),
        };
      }),
    };
  }
}

// Deletes keys older than 24 hours. The worker calls this on each pass.
export async function forgetExpiredIdempotencyKeys(database: Knex, now = new Date()): Promise<void> {
  await database("idempotency_keys").where("created_at", "<", new Date(now.getTime() - keyLifetimeMs)).delete();
}

async function insertSession(trx: Knex.Transaction, session: Session): Promise<Session> {
  const [row] = await trx("sessions")
    .insert({
      tutor_id: session.tutorId,
      course: session.course,
      topic: session.topic,
      starts_at: session.startsAt,
      ends_at: session.endsAt,
      capacity: session.capacity,
      meeting_url: session.meetingUrl,
    })
    .returning<SessionRow[]>([
      "id",
      "tutor_id",
      "course",
      "topic",
      "starts_at",
      "ends_at",
      "capacity",
      "meeting_url",
      "created_at",
    ]);
  if (!row) {
    throw new Error("The session insert did not return a row.");
  }
  return toSession(row, []);
}

/**
 * Locks the session, then the student, then inserts the booking and its two outbox rows.
 * The student lock makes a student's bookings take turns, so two at once into
 * overlapping sessions can't both see the other as missing.
 */
async function reserveSeat(
  trx: Knex.Transaction,
  sessionId: number,
  studentId: number,
  correlationId: string,
  book: (session: Session, heldSessions: { startsAt: Date; endsAt: Date }[]) => Booking,
): Promise<BookingDetails | null> {
  const sessionRow = await trx<SessionRow>("sessions").where({ id: sessionId }).forUpdate().first();
  if (!sessionRow) {
    return null;
  }
  // FOR NO KEY UPDATE, not FOR UPDATE: the idempotency key inserted earlier in this
  // transaction already holds a foreign-key lock on this row, and so does a second
  // booking by the same student. FOR UPDATE waits on those locks, so two bookings
  // would wait on each other (a deadlock). This lock ignores them, but two bookings
  // by one student still take turns here.
  const student = await trx<StudentRow>("users").where({ id: studentId }).forNoKeyUpdate().first("id", "email", "name");
  if (!student) {
    throw new Error("The student account does not exist.");
  }
  // Read after the student lock, so a booking this student made a moment ago is already committed.
  const heldRows = await trx<SessionRow>("sessions")
    .join("bookings", "bookings.session_id", "sessions.id")
    .where("bookings.student_id", studentId)
    .andWhere("bookings.status", "CONFIRMED")
    .andWhereNot("sessions.id", sessionId)
    .select("sessions.starts_at", "sessions.ends_at");
  const heldSessions = heldRows.map((row) => ({ startsAt: asDate(row.starts_at), endsAt: asDate(row.ends_at) }));
  const bookingRows = await trx<BookingRow>("bookings").where({ session_id: sessionId });
  const session = toSession(sessionRow, bookingRows.map(toBooking));
  const booking = book(session, heldSessions);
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
  const queued = emailsForBooking({
    recipientEmail: student.email,
    studentName: student.name,
    course: session.course,
    topic: session.topic,
    startsAt: session.startsAt,
    endsAt: session.endsAt,
    bookedAt: booking.createdAt,
  });
  const outboxRows = await trx("outbox")
    .insert(
      queued.map((email) => ({
        booking_id: saved.id,
        kind: email.kind,
        status: "PENDING",
        recipient_email: email.recipientEmail,
        subject: email.subject,
        body: email.body,
        send_after: email.sendAfter,
        correlation_id: correlationId,
        attempts: 0,
      })),
    )
    .returning<{ kind: string; status: string }[]>(["kind", "status"]);
  const tutor = await trx<TutorRow>("users").where({ id: sessionRow.tutor_id }).first("id", "name");
  return {
    booking: toBooking(saved),
    session,
    tutorName: tutor?.name ?? "",
    confirmationEmail: emailStatus(outboxRows, "CONFIRMATION"),
    reminderEmail: emailStatus(outboxRows, "REMINDER"),
  };
}

/**
 * Adds each booking's session, tutor name, and email statuses, keeping the order given.
 * The sessions come back without their bookings, so they are for reading the
 * session's details only, not for counting seats.
 */
async function loadBookingDetails(database: Knex, bookings: Booking[]): Promise<BookingDetails[]> {
  if (bookings.length === 0) {
    return [];
  }
  const sessionIds = [...new Set(bookings.map((booking) => booking.sessionId))];
  const sessionRows = await database<SessionRow>("sessions").whereIn("id", sessionIds);
  const sessions = new Map(sessionRows.map((row) => [row.id, toSession(row, [])]));
  const tutorIds = [...new Set(sessionRows.map((row) => row.tutor_id))];
  const tutorRows = await database<TutorRow>("users").whereIn("id", tutorIds).select("id", "name");
  const tutorNames = new Map(tutorRows.map((row) => [row.id, row.name]));
  const emailRows = await database<EmailRow>("outbox")
    .whereIn("booking_id", bookings.map(savedId))
    .select("booking_id", "kind", "status");
  return bookings.map((booking) => {
    const session = sessions.get(booking.sessionId);
    if (!session) {
      throw new Error(`Session ${booking.sessionId} does not exist.`);
    }
    const emails = emailRows.filter((email) => email.booking_id === savedId(booking));
    return {
      booking,
      session,
      tutorName: tutorNames.get(session.tutorId) ?? "",
      confirmationEmail: emailStatus(emails, "CONFIRMATION"),
      reminderEmail: emailStatus(emails, "REMINDER"),
    };
  });
}

function isIdempotencyConflict(error: unknown): boolean {
  const candidate = (error ?? {}) as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = candidate.code ?? candidate.cause?.code;
  const constraint = candidate.constraint ?? candidate.cause?.constraint;
  return code === "23505" && constraint === "idempotency_keys_pkey";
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
    row.meeting_url ?? null,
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

// A booking loaded from the database always has an id.
function savedId(booking: Booking): number {
  if (booking.id === null) {
    throw new Error("The booking has not been saved.");
  }
  return booking.id;
}

// Reads the status of one kind of email from a booking's outbox rows.
function emailStatus(rows: { kind: string; status: string }[], kind: "CONFIRMATION" | "REMINDER"): EmailStatus {
  const row = rows.find((candidate) => candidate.kind === kind);
  if (row?.status === "PENDING" || row?.status === "SENT" || row?.status === "FAILED") {
    return row.status;
  }
  throw new Error(`The ${kind.toLowerCase()} outbox row was not saved.`);
}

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
