/*
What the service can ask the database for.
These are the questions. The SQL that answers them lives in the data source.
*/

import type { Booking } from "./booking.js";
import type { EmailStatus } from "./outbox.js";
import type { Session } from "./session.js";
import type { User } from "./user.js";

// --- Types -------------------------------------------------------------------

// A session that is scheduled to happen in the future.
export type ScheduledSession = {
  session: Session;
  tutorName: string;
};

// A saved booking, the session it is in, and the status of its two emails.
// Booking, cancelling, and listing a student's bookings all return this.
export type BookingDetails = {
  booking: Booking;
  session: Session;
  tutorName: string;
  confirmationEmail: EmailStatus;
  reminderEmail: EmailStatus;
};

// One confirmed student on a tutor's roster, with the status of their two emails.
export type RosterAttendee = {
  booking: Booking;
  student: { id: number; name: string; email: string };
  confirmationEmail: EmailStatus;
  reminderEmail: EmailStatus;
};

// A session with its tutor's name and its confirmed students.
export type SessionRoster = {
  session: Session;
  tutorName: string;
  attendees: RosterAttendee[];
};

// One Idempotency-Key attempt. The hash is of the operation, path, and body.
export type IdempotencyClaim = {
  userId: number;
  key: string;
  operation: "createSession" | "createBooking";
  requestHash: string;
};

// What an idempotent call returns to the handler: the first result, or a replay of it.
export type StoredResponse = {
  status: number;
  body: unknown;
  replayed: boolean;
};

// The writes that share the idempotency key's transaction.
export type UnitOfWork = {
  insert(session: Session): Promise<Session>;
  reserveSeat(
    sessionId: number,
    studentId: number,
    correlationId: string,
    book: (session: Session, heldSessions: { startsAt: Date; endsAt: Date }[]) => Booking,
  ): Promise<BookingDetails | null>;
};

// --- Repositories ------------------------------------------------------------

// A repository for users.
export interface UserRepository {
  findById(id: number): Promise<User | null>;
  passwordMatches(email: string, password: string): Promise<User | null>;
}

// A repository for sessions.
export interface SessionRepository {
  listUpcoming(now: Date, course?: string): Promise<ScheduledSession[]>;
  /**
   * Runs `perform` once for this key. A second call with the same key replays
   * the stored response. A second call with a different request returns `{ reused: true }`.
   * The key row, the session or booking, and the outbox rows commit together.
   */
  once(
    claim: IdempotencyClaim,
    perform: (work: UnitOfWork) => Promise<{ status: number; body: unknown }>,
  ): Promise<StoredResponse | { reused: true }>;
  /**
   * Locks the booking row, runs `change` on it, and saves the result, in one
   * transaction. Returns null when the booking does not exist. If `change`
   * throws, nothing is saved.
   */
  cancelBooking(bookingId: number, change: (booking: Booking, session: Session) => void): Promise<BookingDetails | null>;
  // Every booking the student has, cancelled ones included, soonest session first.
  listBookingsFor(studentId: number): Promise<BookingDetails[]>;
  // The session and its confirmed students, earliest booking first. Null when the session does not exist.
  findRoster(sessionId: number): Promise<SessionRoster | null>;
}
