/*
The use cases another interface can call.
listSessions and publishSession load and save through the repositories.
The seat count and the session checks stay on the Session object.
*/

import type { Booking } from "../domain/booking.js";
import { DomainError } from "../domain/error.js";
import type { EmailStatus } from "../domain/outbox.js";
import type {
  BookingDetails,
  IdempotencyClaim,
  SessionRepository,
  StoredResponse,
  UserRepository,
} from "../domain/repositories.js";
import { assertCourseCode, Session } from "../domain/session.js";
import { accessTokenLifetimeSeconds, signAccessToken, type AccessCaller } from "./tokens.js";
import { errorDocument, type Outcome } from "./outcome.js";

// --- Types -------------------------------------------------------------------

// The view of a session built for the client from a session object.
export type SessionView = {
  id: number;
  tutor: { id: number; name: string };
  course: string;
  topic: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  seatsRemaining: number;
  meetingUrl: string | null;
  createdAt: string;
};

// The view of a booking built for the client.
export type BookingView = {
  id: number;
  session: {
    id: number;
    course: string;
    topic: string;
    startsAt: string;
    endsAt: string;
    tutor: { id: number; name: string };
  };
  status: "CONFIRMED" | "CANCELLED";
  note: string | null;
  confirmationEmail: EmailStatus;
  reminderEmail: EmailStatus;
  createdAt: string;
  cancelledAt: string | null;
};

// The view of a tutor's roster built for the client.
export type RosterView = {
  session: SessionView;
  attendees: {
    bookingId: number;
    student: { id: number; name: string; email: string };
    note: string | null;
    bookedAt: string;
    confirmationEmail: EmailStatus;
    reminderEmail: EmailStatus;
  }[];
};

// The token a successful login returns which is what comes back from the login function.
export type LoginResult = {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
};

// The input to publish a new session which are what comes in from the publishSession function.
export type PublishSessionInput = {
  course: string;
  topic: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  meetingUrl?: string | null;
};

// The input to list sessionns which are what comes in from the listSessions function.
export type SessionQuery = {
  now: Date;
  course?: string;
  open?: boolean;
};

// --- Use cases ---------------------------------------------------------------

export class StudyNookService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
  ) {}

  /**
   * Lists upcoming sessions. A bad course code returns INVALID_COURSE.
   * When `open` is true, full sessions are left out 
   * On susccess, a ScheduledSession object is turned into a SessionView object.
   * GET / sessions - List upcoming sessions
   */
  async listSessions(query: SessionQuery): Promise<Outcome<SessionView[]>> {
    // 1. Check if the course code is valid.
    if (query.course !== undefined) {
      try {
        assertCourseCode(query.course);
      } catch (error) {
        return failure(error);
      }
    }
    // 2. List the upcoming sessions.
    const scheduled = await this.sessions.listUpcoming(query.now, query.course);
    // 3. Filter the sessions to only include open sessions.
    const views = scheduled
      .filter((row) => !query.open || row.session.seatsRemaining() > 0)
      .map((row) => toView(row.session, row.tutorName));
    // 4. Return the sessions.
    return { ok: true, value: views };
  }

  /**
   * Publishes a session for the calling tutor. The caller's id and role come
   * from the verified token, never from the request body.
   * A student returns FORBIDDEN. An account that no longer exists returns UNKNOWN_CALLER.
   * A bad course, topic, time, or capacity returns that domain code, and so does
   * a session that does not start in the future (INVALID_TIME).
   * On success, a Session object is turned into a SessionView object.
   * POST / sessions - tutor publishes a session
   */
  async publishSession(
    caller: AccessCaller,
    input: PublishSessionInput,
    claim: IdempotencyClaim,
    correlationId: string,
  ): Promise<StoredResponse | { reused: true }> {
    const now = new Date();
    return this.sessions.once(claim, async (work) => {
      try {
        if (caller.role !== "TUTOR") {
          return errorDocument("FORBIDDEN", "Only tutors can publish sessions.", correlationId);
        }
        const tutor = await this.users.findById(caller.id);
        if (!tutor) {
          return errorDocument("UNKNOWN_CALLER", "This account no longer exists.", correlationId);
        }
        const saved = await work.insert(Session.create({ tutorId: caller.id, ...input }, now));
        return { status: 201, body: toView(saved, tutor.name) };
      } catch (error) {
        return storedFailure(error, correlationId);
      }
    });
  }

  /**
   * Books one seat for the calling student. The student's id and role come from
   * the verified token. A tutor returns FORBIDDEN. A missing session returns
   * SESSION_NOT_FOUND. The domain refuses a started session, a second seat for
   * the same student (ALREADY_BOOKED), a session that overlaps one the student
   * already holds (TIME_CONFLICT), and a full session (SESSION_FULL).
   * The locking happens in the repository's reserveSeat transaction.
   * POST / sessions/{sessionId}/bookings - Reserve a seat
   */
  async bookSeat(
    caller: AccessCaller,
    sessionId: number,
    note: string | null,
    claim: IdempotencyClaim,
    correlationId: string,
  ): Promise<StoredResponse | { reused: true }> {
    const now = new Date();
    return this.sessions.once(claim, async (work) => {
      try {
        if (caller.role !== "STUDENT") {
          return errorDocument("FORBIDDEN", "Only students can book a seat.", correlationId);
        }
        const reserved = await work.reserveSeat(sessionId, caller.id, correlationId, (session, heldSessions) =>
          session.book(caller.id, note, now, heldSessions),
        );
        if (!reserved) {
          return errorDocument("SESSION_NOT_FOUND", "Session not found.", correlationId);
        }
        // Only a new booking reports the seats left, right after it took one.
        return {
          status: 201,
          body: { ...toBookingView(reserved), seatsRemaining: reserved.session.seatsRemaining() },
        };
      } catch (error) {
        return storedFailure(error, correlationId);
      }
    });
  }

  /**
   * Cancels a booking for the calling student. A tutor returns FORBIDDEN.
   * Someone else's booking returns BOOKING_NOT_FOUND, the same as a missing
   * one, so a student cannot learn which booking ids exist. A booking whose
   * session already started returns SESSION_ALREADY_STARTED. Cancelling an
   * already-cancelled booking returns it unchanged.
   * DELETE /bookings/{bookingId} - Cancel your own booking
   */
  async cancelBooking(caller: AccessCaller, bookingId: number): Promise<Outcome<BookingView>> {
    if (caller.role !== "STUDENT") {
      return { ok: false, code: "FORBIDDEN", message: "Only students can cancel a booking." };
    }
    const now = new Date();
    try {
      const cancelled = await this.sessions.cancelBooking(bookingId, (booking, session) => {
        // The per-user rule: only the student who holds the booking may cancel it.
        if (booking.studentId !== caller.id) {
          throw new DomainError("BOOKING_NOT_FOUND", "Booking not found.");
        }
        booking.cancel(now, session.startsAt);
      });
      if (!cancelled) {
        return { ok: false, code: "BOOKING_NOT_FOUND", message: "Booking not found." };
      }
      return { ok: true, value: toBookingView(cancelled) };
    } catch (error) {
      return failure(error);
    }
  }

  /**
   * Lists the calling student's own bookings. A tutor returns FORBIDDEN.
   * The student id comes from the token, so there is no way to ask for someone else's.
   * GET /me/bookings - List your own bookings
   */
  async listMyBookings(caller: AccessCaller): Promise<Outcome<BookingView[]>> {
    if (caller.role !== "STUDENT") {
      return { ok: false, code: "FORBIDDEN", message: "Only students have bookings." };
    }
    const bookings = await this.sessions.listBookingsFor(caller.id);
    return { ok: true, value: bookings.map(toBookingView) };
  }

  /**
   * Shows the calling tutor who is booked into one of their own sessions.
   * A student returns FORBIDDEN. Another tutor's session returns
   * SESSION_NOT_FOUND, the same as a missing one.
   * GET /sessions/{sessionId}/roster - See who is booked into your session
   */
  async getRoster(caller: AccessCaller, sessionId: number): Promise<Outcome<RosterView>> {
    if (caller.role !== "TUTOR") {
      return { ok: false, code: "FORBIDDEN", message: "Only tutors can see a roster." };
    }
    const roster = await this.sessions.findRoster(sessionId);
    // The per-user rule: a tutor only sees the roster of a session they own.
    if (!roster || roster.session.tutorId !== caller.id) {
      return { ok: false, code: "SESSION_NOT_FOUND", message: "Session not found." };
    }
    return {
      ok: true,
      value: {
        session: toView(roster.session, roster.tutorName),
        attendees: roster.attendees.map((attendee) => ({
          bookingId: savedBookingId(attendee.booking),
          student: attendee.student,
          note: attendee.booking.note,
          bookedAt: attendee.booking.createdAt.toISOString(),
          confirmationEmail: attendee.confirmationEmail,
          reminderEmail: attendee.reminderEmail,
        })),
      },
    };
  }

  /**
   * Checks an email and password, then signs a token for that account.
   * A wrong email and a wrong password both return INVALID_CREDENTIALS.
   * POST /auth/token - Login a user and get a token
   */
  async login(email: string, password: string, jwtSecret: string): Promise<Outcome<LoginResult>> {
    // 1. Check if the user exists.
    const user = await this.users.passwordMatches(email, password);
    // 2. Check if the user exists.
    if (!user) {
      return { ok: false, code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." };
    }
    // 3. Sign a token for the user.
    const accessToken = await signAccessToken({ id: user.id, role: user.role }, jwtSecret);
    // 4. Return the token.
    return {
      ok: true,
      value: { accessToken, tokenType: "Bearer", expiresIn: accessTokenLifetimeSeconds },
    };
  }
}

// --- Helpers -----------------------------------------------------------------

/**
 * Turns a saved session into the plain view a caller receives.
 * An unsaved session has no id yet, so this throws.
 */
function toView(session: Session, tutorName: string): SessionView {
  if (session.id === null || session.createdAt === null) {
    throw new Error("A session view needs a saved session.");
  }
  return {
    id: session.id,
    tutor: { id: session.tutorId, name: tutorName },
    course: session.course,
    topic: session.topic,
    startsAt: session.startsAt.toISOString(),
    endsAt: session.endsAt.toISOString(),
    capacity: session.capacity,
    seatsRemaining: session.seatsRemaining(),
    meetingUrl: session.meetingUrl,
    createdAt: session.createdAt.toISOString(),
  };
}

/**
 * Turns a saved booking into the plain view a caller receives.
 * The email statuses come from the booking's two outbox rows.
 */
function toBookingView(details: BookingDetails): BookingView {
  const { booking, session, tutorName, confirmationEmail, reminderEmail } = details;
  if (session.id === null) {
    throw new Error("A booking view needs a saved session.");
  }
  const cancelledAt = booking.cancelledAtTime();
  return {
    id: savedBookingId(booking),
    session: {
      id: session.id,
      course: session.course,
      topic: session.topic,
      startsAt: session.startsAt.toISOString(),
      endsAt: session.endsAt.toISOString(),
      tutor: { id: session.tutorId, name: tutorName },
    },
    status: booking.currentStatus(),
    note: booking.note,
    confirmationEmail,
    reminderEmail,
    createdAt: booking.createdAt.toISOString(),
    cancelledAt: cancelledAt === null ? null : cancelledAt.toISOString(),
  };
}

// A booking read from the database always has an id.
function savedBookingId(booking: Booking): number {
  if (booking.id === null) {
    throw new Error("A booking view needs a saved booking.");
  }
  return booking.id;
}

/**
 * Turns a DomainError into a failed Outcome. Any other error is thrown.
 */
function failure(error: unknown): Outcome<never> {
  if (error instanceof DomainError) {
    return { ok: false, code: error.code, message: error.message };
  }
  throw error;
}

// A domain rule becomes the stored error. Anything else still rolls the attempt back.
function storedFailure(error: unknown, correlationId: string): { status: number; body: unknown } {
  if (error instanceof DomainError) {
    return errorDocument(error.code, error.message, correlationId);
  }
  throw error;
}
