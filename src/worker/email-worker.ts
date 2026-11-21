/*
Sends due outbox rows to Postbox, outside the booking request.
Each row is tried up to three times. The next try is stored on the row,
so the worker can send other emails in between and a restart keeps the wait.
A timeout is checked with GET before the next POST, so a lost reply is not sent twice.
*/

import { backoffMs } from "../domain/outbox.js";
import type { DueEmail, KnexOutboxRepository } from "../data-source/outbox-repository.js";
import type { Knex } from "knex";
import type { PostboxClient } from "./postbox-client.js";

export type WorkerOptions = {
  maxAttempts: number;
  backoffMs: number;
  pollMs: number;
  purgeIdempotencyKeys: () => Promise<void>;
};

export class EmailWorker {
  private stopped = false;

  constructor(
    private readonly outbox: KnexOutboxRepository,
    private readonly postbox: PostboxClient,
    private readonly options: WorkerOptions,
  ) {}

  /**
   * Keeps sending until stop() is called.
   * An empty pass waits `pollMs` before looking again.
   * The email already in progress finishes before this returns.
   */
  async start(): Promise<void> {
    while (!this.stopped) {
      const sent = await this.runOnce(new Date());
      if (this.stopped) {
        return;
      }
      if (sent === 0) {
        await sleep(this.options.pollMs);
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }

  /**
   * Sends every row that is due now, one locked row at a time.
   * Returns how many rows were taken.
   */
  async runOnce(now: Date): Promise<number> {
    await this.options.purgeIdempotencyKeys();
    let count = 0;
    while (!this.stopped) {
      const worked = await this.outbox.withNextDue(now, (email, trx) => this.deliver(email, trx));
      if (!worked) {
        break;
      }
      count += 1;
    }
    return count;
  }

  /**
   * One try for one locked row. The booking is not touched.
   * A failure stores `next_attempt_at` and returns, so the next email can go out.
   */
  private async deliver(email: DueEmail, trx: Knex.Transaction): Promise<void> {
    const attempts = email.attempts + 1;
    if (email.attempts >= this.options.maxAttempts) {
      await this.outbox.recordFailure(trx, email.id, email.attempts, true, null);
      return;
    }

    const key = String(email.id);
    const result = await this.postbox.send(
      {
        to: email.recipientEmail,
        subject: email.subject,
        body: email.body,
        correlationId: email.correlationId,
      },
      key,
    );

    if (result === "sent") {
      await this.outbox.markSent(trx, email.id, attempts, new Date());
      logAttempt(email, attempts, "sent");
      return;
    }

    // The reply may have been lost. Ask Postbox before sending a second time.
    if (result === "timeout") {
      const accepted = await this.postbox.alreadyAccepted(key);
      if (accepted) {
        await this.outbox.markSent(trx, email.id, attempts, new Date());
        logAttempt(email, attempts, "sent-after-timeout");
        return;
      }
    }

    const failed = attempts >= this.options.maxAttempts;
    const nextAttemptAt = failed ? null : new Date(Date.now() + backoffMs(attempts, this.options.backoffMs));
    await this.outbox.recordFailure(trx, email.id, attempts, failed, nextAttemptAt);
    logAttempt(email, attempts, failed ? "failed" : "retry");
  }
}

function logAttempt(email: DueEmail, attempt: number, result: string): void {
  console.log(
    JSON.stringify({
      message: "email attempt",
      outboxId: email.id,
      bookingId: email.bookingId,
      correlationId: email.correlationId,
      attempt,
      result,
    }),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
