/*
Calls Postbox over HTTP.
The outbox row id is the idempotency key, so a repeated send is the same email.
*/

export type SendResult = "sent" | "rejected" | "timeout";

export type OutgoingEmail = {
  to: string;
  subject: string;
  body: string;
  correlationId: string;
};

export class PostboxClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
  ) {}

  /**
   * POST /messages. A 200 or 201 means Postbox kept the email.
   * A timeout or a dropped connection is "timeout": the email may already be stored.
   * Any other completed response is "rejected".
   */
  async send(email: OutgoingEmail, idempotencyKey: string): Promise<SendResult> {
    try {
      const response = await fetch(new URL("/messages", this.baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify(email),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status === 200 || response.status === 201) {
        return "sent";
      }
      return "rejected";
    } catch (error) {
      if (isTimeout(error) || isConnectionFailure(error)) {
        return "timeout";
      }
      throw error;
    }
  }

  /**
   * GET /messages/{key}. True only when Postbox already accepted that key.
   * A timeout or a down Postbox answers false, and the caller tries the send again.
   */
  async alreadyAccepted(idempotencyKey: string): Promise<boolean> {
    try {
      const response = await fetch(new URL(`/messages/${encodeURIComponent(idempotencyKey)}`, this.baseUrl), {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        return false;
      }
      const body = (await response.json()) as { accepted?: unknown };
      return body.accepted === true;
    } catch {
      return false;
    }
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function isConnectionFailure(error: unknown): boolean {
  return error instanceof TypeError;
}
