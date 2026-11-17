/*
The two emails a booking queues, and how the worker spaces its retries.
The booking request only builds the emails. The worker is what sends them.
*/

// A reminder is due 24 hours before the session starts.
const reminderLeadMs = 24 * 60 * 60 * 1000;

export type EmailStatus = "PENDING" | "SENT" | "FAILED";

export type EmailKind = "CONFIRMATION" | "REMINDER";

// One row the booking transaction will insert into outbox.
export type QueuedEmail = {
  kind: EmailKind;
  recipientEmail: string;
  subject: string;
  body: string;
  sendAfter: Date;
};

export type BookingEmailInput = {
  recipientEmail: string;
  studentName: string;
  course: string;
  topic: string;
  startsAt: Date;
  endsAt: Date;
  bookedAt: Date;
};

/**
 * A confirmation is due immediately. A reminder is due 24 hours before the
 * session. Both are queued even when the session starts sooner than that,
 * so the reminder is already due and the worker can send it on its next pass.
 */
export function emailsForBooking(input: BookingEmailInput): QueuedEmail[] {
  const when = `${input.course} (${input.topic})`;
  const starts = input.startsAt.toISOString();
  const ends = input.endsAt.toISOString();
  return [
    {
      kind: "CONFIRMATION",
      recipientEmail: input.recipientEmail,
      subject: `StudyNook: you're booked for ${input.course}`,
      body: `Hi ${input.studentName}, you're booked for ${when} from ${starts} to ${ends}.`,
      sendAfter: input.bookedAt,
    },
    {
      kind: "REMINDER",
      recipientEmail: input.recipientEmail,
      subject: `StudyNook: reminder for ${input.course}`,
      body: `Hi ${input.studentName}, ${when} starts at ${starts}.`,
      sendAfter: new Date(input.startsAt.getTime() - reminderLeadMs),
    },
  ];
}

// A row is tried at most this many times. The third failure marks it FAILED.
export const maxEmailAttempts = 3;

/**
 * Wait after a failed attempt before the next one.
 * Attempt 1 waits `baseMs`, attempt 2 waits twice that, and so on.
 */
export function backoffMs(attempt: number, baseMs: number): number {
  return baseMs * 2 ** (attempt - 1);
}
