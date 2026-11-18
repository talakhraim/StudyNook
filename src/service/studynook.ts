/*
The use cases another interface can call.
listSessions and publishSession load and save through the repositories.
The seat count and the session checks stay on the Session object.
*/

import { DomainError } from "../domain/error.js";
import type { EmailStatus } from "../domain/outbox.js";
import type { SessionRepository, UserRepository } from "../domain/repositories.js";
import type { Booking } from "../domain/booking.js";
import { assertCourseCode, Session } from "../domain/session.js";
import { accessTokenLifetimeSeconds, signAccessToken, type AccessCaller } from "./tokens.js";
import type { Outcome } from "./outcome.js";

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

// The view of a new booking built for the client.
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
  seatsRemaining: number;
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
   * A bad course, topic, time, or capacity returns that domain code.
   * On success, a Session object is turned into a SessionView object.
   * POST / sessions - tutor publishes a session
   */
  async publishSession(caller: AccessCaller, input: PublishSessionInput): Promise<Outcome<SessionView>> {
    // 1. Check if the caller is a tutor.
    if (caller.role !== "TUTOR") {
      return { ok: false, code: "FORBIDDEN", message: "Only tutors can publish sessions." };
    }
    const tutorId = caller.id;
    const tutor = await this.users.findById(tutorId);
    // 2. Check if the tutor exists.
    if (!tutor) {
      return { ok: false, code: "UNKNOWN_CALLER", message: "This account no longer exists." };
    }

    // 3. Create a new session object.
    let session: Session;
    try {
      session = Session.create({ tutorId, ...input }); // Create a new session object.
    } catch (error) {
      return failure(error);
    }
    // 4. Save the session to the database.
    const saved = await this.sessions.insert(session); // Save the session to the database.
    // 5. Return the session as a SessionView object.
    return { ok: true, value: toView(saved, tutor.name) };
  }

  /**
   * Books one seat for the calling student. The student's id and role come from
   * the verified token. A tutor returns FORBIDDEN. A missing session returns
   * SESSION_NOT_FOUND. The domain refuses a started session, a second seat for
   * the same student (ALREADY_BOOKED), and a full session (SESSION_FULL).
   * The locking happens in the repository's reserveSeat transaction.
   * POST / sessions/{sessionId}/bookings - Reserve a seat
   */
  async bookSeat(
    caller: AccessCaller,
    sessionId: number,
    note: string | null,
    correlationId: string,
  ): Promise<Outcome<BookingView>> {
    // Authorization lives here, in the service layer, so the rule holds for any interface.
    // 1. Check if the caller is a student.
    if (caller.role !== "STUDENT") {
      return { ok: false, code: "FORBIDDEN", message: "Only students can book a seat." };
    }
    // 2. Check if the session exists.
    const now = new Date();
    let reserved;
    try {
      reserved = await this.sessions.reserveSeat(sessionId, caller.id, correlationId, (session) =>
        session.book(caller.id, note, now),
      );
    } catch (error) {
      return failure(error);
    }
    // 3. Check if the session was reserved.
    if (!reserved) {
      return { ok: false, code: "SESSION_NOT_FOUND", message: "Session not found." };
    }
    // 4. Return the booking as a BookingView object.
    return {
      ok: true,
      value: toBookingView(
        reserved.booking,
        reserved.session,
        reserved.tutorName,
        reserved.confirmationEmail,
        reserved.reminderEmail,
      ),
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
 * The email statuses are the outbox rows written in the booking transaction.
 */
function toBookingView(
  booking: Booking,
  session: Session,
  tutorName: string,
  confirmationEmail: EmailStatus,
  reminderEmail: EmailStatus,
): BookingView {
  if (booking.id === null || session.id === null) {
    throw new Error("A booking view needs a saved booking.");
  }
  const cancelledAt = booking.cancelledAtTime();
  return {
    id: booking.id,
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
    seatsRemaining: session.seatsRemaining(),
  };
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
