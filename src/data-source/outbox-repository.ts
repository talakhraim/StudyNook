/*
Reads due outbox rows and records what the worker did with them.
A due row is locked with FOR UPDATE SKIP LOCKED, so a second worker skips it.
The booking row is never updated here. A failed email stays a confirmed seat.
*/

import type { Knex } from "knex";

// --- Types -------------------------------------------------------------------

export type DueEmail = {
  id: number;
  bookingId: number;
  recipientEmail: string;
  subject: string;
  body: string;
  correlationId: string;
  attempts: number;
};

type OutboxRow = {
  id: number;
  booking_id: number;
  recipient_email: string;
  subject: string;
  body: string;
  correlation_id: string;
  attempts: number;
};

// --- Queries -----------------------------------------------------------------

export class KnexOutboxRepository {
  constructor(private readonly database: Knex) {}

  /**
   * Locks the next pending row whose send time and retry time have both arrived
   * and whose booking is still CONFIRMED. A cancelled booking's emails are never
   * sent and stay PENDING. The booking is checked in a subquery, so only the
   * outbox row is locked, never the booking.
   * Another worker's SKIP LOCKED passes over that row until this transaction ends.
   * `handle` runs while the lock is held, including the Postbox call.
   * Returns false when nothing is due.
   */
  async withNextDue(
    now: Date,
    handle: (email: DueEmail, trx: Knex.Transaction) => Promise<void>,
  ): Promise<boolean> {
    return this.database.transaction(async (trx) => {
      const row = await trx<OutboxRow>("outbox")
        .where("status", "PENDING")
        .andWhere("send_after", "<=", now)
        .andWhere((builder) => {
          builder.whereNull("next_attempt_at").orWhere("next_attempt_at", "<=", now);
        })
        .whereExists(
          trx("bookings")
            .select("bookings.id")
            .whereRaw("bookings.id = outbox.booking_id")
            .andWhere("bookings.status", "CONFIRMED"),
        )
        .orderBy("send_after", "asc")
        .forUpdate()
        .skipLocked()
        .first("id", "booking_id", "recipient_email", "subject", "body", "correlation_id", "attempts");
      if (!row) {
        return false;
      }
      await handle(toDueEmail(row), trx);
      return true;
    });
  }

  /**
   * The Postbox call was accepted. `sent_at` is set in the same update,
   * which is what the status check in the database requires.
   */
  async markSent(trx: Knex.Transaction, id: number, attempts: number, at: Date): Promise<void> {
    await trx("outbox").where({ id, status: "PENDING" }).update({
      status: "SENT",
      attempts,
      sent_at: at,
      next_attempt_at: null,
    });
  }

  /**
   * Counts one failed try. A try that is not the last one also stores when
   * the worker may pick the row up again. The last try sets FAILED.
   * The booking row is left alone.
   */
  async recordFailure(
    trx: Knex.Transaction,
    id: number,
    attempts: number,
    failed: boolean,
    nextAttemptAt: Date | null,
  ): Promise<void> {
    await trx("outbox")
      .where({ id, status: "PENDING" })
      .update({
        attempts,
        status: failed ? "FAILED" : "PENDING",
        next_attempt_at: failed ? null : nextAttemptAt,
      });
  }
}

// --- Row mapping -------------------------------------------------------------

function toDueEmail(row: OutboxRow): DueEmail {
  return {
    id: row.id,
    bookingId: row.booking_id,
    recipientEmail: row.recipient_email,
    subject: row.subject,
    body: row.body,
    correlationId: row.correlation_id,
    attempts: Number(row.attempts),
  };
}
