/*
Reads due outbox rows and records what the worker did with them.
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
   * Pending rows whose send time has arrived, soonest first.
   * A reminder that is still in the future is left for a later pass.
   */
  async due(now: Date, limit: number): Promise<DueEmail[]> {
    const rows = await this.database<OutboxRow>("outbox")
      .where("status", "PENDING")
      .andWhere("send_after", "<=", now)
      .orderBy("send_after", "asc")
      .limit(limit)
      .select("id", "booking_id", "recipient_email", "subject", "body", "correlation_id", "attempts");
    return rows.map(toDueEmail);
  }

  /**
   * The Postbox call was accepted. `sent_at` is set in the same update,
   * which is what the status check in the database requires.
   */
  async markSent(id: number, attempts: number, at: Date): Promise<void> {
    await this.database("outbox").where({ id, status: "PENDING" }).update({
      status: "SENT",
      attempts,
      sent_at: at,
    });
  }

  /**
   * Counts one failed try. The last try also sets FAILED.
   * The booking row is left alone.
   */
  async recordFailure(id: number, attempts: number, failed: boolean): Promise<void> {
    await this.database("outbox")
      .where({ id, status: "PENDING" })
      .update({
        attempts,
        status: failed ? "FAILED" : "PENDING",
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
