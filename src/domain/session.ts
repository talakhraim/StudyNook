/*
The rules for a tutoring session.
Seats remaining are capacity minus confirmed bookings, counted here and nowhere else.
book() is the only way a seat is taken.
*/

import { Booking } from "./booking.js";
import { DomainError } from "./error.js";

const courseCode = /^[A-Z]{3,4}[0-9]{3}$/;
// An https link with no spaces. Only https, so a javascript: or other scheme can never be stored.
const meetingUrlPattern = /^https:\/\/[^\s\[\]]+$/;

// --- Types -------------------------------------------------------------------

export type NewSessionInput = {
  tutorId: number;
  course: string;
  topic: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  meetingUrl?: string | null;
};

// --- Checks ------------------------------------------------------------------

export function assertCourseCode(course: string): void {
  if (!courseCode.test(course)) {
    throw new DomainError("INVALID_COURSE", "A course code looks like COMP248.");
  }
}

/**
 * True when the two ranges cross. A range that starts exactly when the
 * other ends does not overlap.
 */
export function overlaps(
  left: { startsAt: Date; endsAt: Date },
  right: { startsAt: Date; endsAt: Date },
): boolean {
  return left.startsAt < right.endsAt && right.startsAt < left.endsAt;
}

// Check if a value is a valid date.
function isDate(value: Date): boolean {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

// --- Session -----------------------------------------------------------------

export class Session {
  private constructor(
    readonly id: number | null,
    readonly tutorId: number,
    readonly course: string,
    readonly topic: string,
    readonly startsAt: Date,
    readonly endsAt: Date,
    readonly capacity: number,
    readonly meetingUrl: string | null,
    readonly createdAt: Date | null,
    private readonly bookings: Booking[],
  ) {}

  // --- Creating and restoring ---

  /**
   * Builds a session that has not been saved. A bad course, topic, time, or
   * capacity throws INVALID_COURSE, INVALID_TOPIC, INVALID_TIME, or INVALID_CAPACITY.
   * A session that does not start after `at` (the time of the request) throws INVALID_TIME.
   * A meeting link that is not https, has spaces, or is over 500 characters throws INVALID_MEETING_URL.
   */
  static create(input: NewSessionInput, at: Date): Session {
    assertCourseCode(input.course); 
    // Ensure the topic is between 1 and 200 characters.
    if (input.topic.length < 1 || input.topic.length > 200) {
      throw new DomainError("INVALID_TOPIC", "A topic must be 1 to 200 characters.");
    }
    // Ensure the start and end times are valid dates and the end time is after the start time.
    if (!isDate(input.startsAt) || !isDate(input.endsAt) || input.endsAt <= input.startsAt) {
      throw new DomainError("INVALID_TIME", "A session must end after it starts.");
    }
    // A new session must start in the future, as the contract says.
    if (input.startsAt <= at) {
      throw new DomainError("INVALID_TIME", "A session must start in the future.");
    }
    // Ensure the capacity is a whole number between 1 and 8.
    if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 8) {
      throw new DomainError("INVALID_CAPACITY", "Capacity must be a whole number from 1 to 8.");
    }
    // The meeting link is optional. If given, it must be an https link of at most 500 characters.
    const meetingUrl = input.meetingUrl ?? null;
    if (meetingUrl !== null && (!meetingUrlPattern.test(meetingUrl) || [...meetingUrl].length > 500)) {
      throw new DomainError("INVALID_MEETING_URL", "A meeting link must be an https:// link of at most 500 characters.");
    }
    return new Session(
      null,
      input.tutorId,
      input.course,
      input.topic,
      input.startsAt,
      input.endsAt,
      input.capacity,
      meetingUrl,
      null,
      [],
    );
  }

  // Form a session object pulled from a row in the database.
  static restore(
    id: number,
    tutorId: number,
    course: string,
    topic: string,
    startsAt: Date,
    endsAt: Date,
    capacity: number,
    meetingUrl: string | null,
    createdAt: Date,
    bookings: Booking[],
  ): Session {
    return new Session(id, tutorId, course, topic, startsAt, endsAt, capacity, meetingUrl, createdAt, bookings);
  }

  // --- Rules ---

  // Capacity minus confirmed bookings. A cancelled booking does not use a seat.
  seatsRemaining(): number {
    const confirmed = this.bookings.filter((booking) => booking.currentStatus() === "CONFIRMED").length;
    return this.capacity - confirmed;
  }

  /**
   * Takes a seat for a student. Refuses a session that already started
   * (SESSION_ALREADY_STARTED), a second confirmed seat (ALREADY_BOOKED),
   * a session that overlaps one the student already holds (TIME_CONFLICT),
   * and a full session (SESSION_FULL). `heldSessions` are the times of the
   * student's confirmed bookings in other sessions.
   */
  book(
    studentId: number,
    note: string | null,
    at: Date,
    heldSessions: { startsAt: Date; endsAt: Date }[],
  ): Booking {
    // Ensure the time is a valid date and is before the session starts.
    if (!isDate(at) || at >= this.startsAt) {
      throw new DomainError("SESSION_ALREADY_STARTED", "This session has already started.");
    }
    // Ensure the student does not already have a confirmed booking for this session.
    const alreadyConfirmed = this.bookings.some(
      (booking) => booking.studentId === studentId && booking.currentStatus() === "CONFIRMED",
    );
    if (alreadyConfirmed) {
      throw new DomainError("ALREADY_BOOKED", "This student already has a seat in this session.");
    }
    // Ensure the student is not booked into another session at the same time.
    if (heldSessions.some((held) => overlaps(held, this))) {
      throw new DomainError("TIME_CONFLICT", "You already have a booking that overlaps this session.");
    }
    // Ensure the session is not full.
    if (this.seatsRemaining() <= 0) {
      throw new DomainError("SESSION_FULL", "This session is full.");
    }
    // Ensure the session has an id.
    if (this.id === null) {
      throw new Error("Save the session before booking a seat.");
    }
    const booking = Booking.confirmed(this.id, studentId, note, at); // Create a confirmed booking object.
    this.bookings.push(booking);
    return booking;
  }
}
