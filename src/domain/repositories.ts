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

// The result of taking a seat: the saved booking and the session it is in.
export type ReservedSeat = {
  booking: Booking;
  session: Session;
  tutorName: string;
  confirmationEmail: EmailStatus;
  reminderEmail: EmailStatus;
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
  insert(session: Session): Promise<Session>;
  /**
   * Takes a seat in one transaction, with the session row and then the student
   * row locked. `book` is the domain rule (Session.book); if it throws, nothing
   * is saved. The same transaction inserts the confirmation and reminder outbox
   * rows. Returns null when the session does not exist.
   */
  reserveSeat(
    sessionId: number,
    studentId: number,
    correlationId: string,
    book: (session: Session) => Booking,
  ): Promise<ReservedSeat | null>;
}
