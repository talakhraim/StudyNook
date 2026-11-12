/*
The result of a use case.
It carries a value or a code. It does not carry an HTTP status.
*/

export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string };
