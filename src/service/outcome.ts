/*
The result of a use case.
It carries a value or a code. It does not carry an HTTP status.
*/

export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string };

const failureStatus: Record<string, { status: number; code: string }> = {
  UNKNOWN_CALLER: { status: 401, code: "UNAUTHENTICATED" },
  FORBIDDEN: { status: 403, code: "FORBIDDEN" },
  SESSION_NOT_FOUND: { status: 404, code: "SESSION_NOT_FOUND" },
  BOOKING_NOT_FOUND: { status: 404, code: "BOOKING_NOT_FOUND" },
  SESSION_FULL: { status: 409, code: "SESSION_FULL" },
  ALREADY_BOOKED: { status: 409, code: "ALREADY_BOOKED" },
  TIME_CONFLICT: { status: 409, code: "TIME_CONFLICT" },
  IDEMPOTENCY_KEY_REUSED: { status: 422, code: "IDEMPOTENCY_KEY_REUSED" },
};

// The JSON error body, with the same status the HTTP handler would send.
export function errorDocument(
  code: string,
  message: string,
  correlationId: string,
): { status: number; body: { error: { code: string; message: string; correlationId: string } } } {
  const mapped = failureStatus[code] ?? { status: 422, code: "VALIDATION_FAILED" };
  return { status: mapped.status, body: { error: { code: mapped.code, message, correlationId } } };
}
