/*
One student's seat in a session.
cancel() is the only way a confirmed seat is released.
*/

import { DomainError } from "./error.js";

// --- Types -------------------------------------------------------------------

export type BookingStatus = "CONFIRMED" | "CANCELLED";

// --- Booking -----------------------------------------------------------------

export class Booking {
  private constructor(
    readonly id: number | null,
    readonly sessionId: number,
    readonly studentId: number,
    private status: BookingStatus,
    readonly note: string | null,
    readonly createdAt: Date,
    private cancelledAt: Date | null,
  ) {}

  // --- Creating and restoring ---

  /**
   * Makes a confirmed booking that has not been saved. A note longer than
   * 500 characters throws INVALID_NOTE.
   */
  static confirmed(sessionId: number, studentId: number, note: string | null, at: Date): Booking {
    if (note !== null && note.length > 500) {
      throw new DomainError("INVALID_NOTE", "A booking note must be 500 characters or fewer.");
    }
    return new Booking(null, sessionId, studentId, "CONFIRMED", note, at, null);
  }

  // Form a booking object pulled from a row in the database.
  static restore(
    id: number,
    sessionId: number,
    studentId: number,
    status: BookingStatus,
    note: string | null,
    createdAt: Date,
    cancelledAt: Date | null,
  ): Booking {
    return new Booking(id, sessionId, studentId, status, note, createdAt, cancelledAt);
  }

  // --- Reading ---

  // Get the current status of the booking which is either CONFIRMED or CANCELLED.
  currentStatus(): BookingStatus {
    return this.status;
  }

  // Get the time the booking was cancelled which is either null if the booking is not cancelled or the date and time the booking was cancelled.
  cancelledAtTime(): Date | null {
    return this.cancelledAt;
  }

  // --- Helpers -----------------------------------------------------------------

  /**
   * Marks the booking cancelled and records when. A booking that is already
   * cancelled stays as it is, even after the session started, so cancelling
   * twice gives the same result. A confirmed seat in a session that already
   * started throws SESSION_ALREADY_STARTED.
   */
  cancel(at: Date, sessionStartsAt: Date): void {
    if (this.status === "CANCELLED") {
      return;
    }
    if (at >= sessionStartsAt) {
      throw new DomainError("SESSION_ALREADY_STARTED", "This session has already started, so the booking can't be cancelled.");
    }
    this.status = "CANCELLED";
    this.cancelledAt = at;
  }
}
