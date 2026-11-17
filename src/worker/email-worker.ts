/*
Sends due outbox rows to Postbox, outside the booking request.
Each row is tried up to three times. The wait doubles after each failure.
A timeout is checked with GET before the next POST, so a lost reply is not sent twice.
*/

import { backoffMs } from "../domain/outbox.js";
import type { DueEmail, KnexOutboxRepository } from "../data-source/outbox-repository.js";
import type { PostboxClient } from "./postbox-client.js";

export type WorkerOptions = {
  maxAttempts: number;
  backoffMs: number;
  pollMs: number;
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
   */
  async start(): Promise<void> {
    while (!this.stopped) {
      const sent = await this.runOnce(new Date());
      if (sent === 0 && !this.stopped) {
        await sleep(this.options.pollMs);
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }

  /**
   * One pass over the rows that are due now.
   * Returns how many rows were looked at.
   */
  async runOnce(now: Date): Promise<number> {
    const due = await this.outbox.due(now, 10);
    for (const email of due) {
      if (this.stopped) {
        break;
      }
      await this.deliver(email);
    }
    return due.length;
  }

  /**
   * Tries one row until Postbox accepts it, or the last try fails.
   * The booking is not touched.
   */
  private async deliver(email: DueEmail): Promise<void> {
    let attempts = email.attempts;
    if (attempts >= this.options.maxAttempts) {
      await this.outbox.recordFailure(email.id, attempts, true);
      return;
    }

    while (attempts < this.options.maxAttempts) {
      attempts += 1;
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
        await this.outbox.markSent(email.id, attempts, new Date());
        logAttempt(email, attempts, "sent");
        return;
      }

      // The reply may have been lost. Ask Postbox before sending a second time.
      if (result === "timeout") {
        const accepted = await this.postbox.alreadyAccepted(key);
        if (accepted) {
          await this.outbox.markSent(email.id, attempts, new Date());
          logAttempt(email, attempts, "sent-after-timeout");
          return;
        }
      }

      const failed = attempts >= this.options.maxAttempts;
      await this.outbox.recordFailure(email.id, attempts, failed);
      logAttempt(email, attempts, failed ? "failed" : "retry");
      if (failed) {
        return;
      }
      await sleep(backoffMs(attempts, this.options.backoffMs));
    }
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
