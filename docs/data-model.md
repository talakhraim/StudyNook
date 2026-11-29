# StudyNook data model

Database: PostgreSQL 16. Schema changes happen only through Knex migrations.
All timestamps are `timestamptz` (stored in UTC).

## Migration plan

| Migration | When | Adds |
|---|---|---|
| `001_initial_schema` | Oct 19–25 | `users`, `sessions`, `bookings` |
| `002_add_outbox` | Nov 10–16 | `outbox` (confirmation and reminder emails) |
| `003_add_outbox_retry` | Nov 17 | nullable `outbox.next_attempt_at` |
| `004_add_meeting_url` | Nov 18 | nullable `sessions.meeting_url` (contract v1.1) |
| `005_add_idempotency_keys` | Nov 21 | `idempotency_keys` |

## Tables in `001_initial_schema`

### `users`

| Column | Type | Rules |
|---|---|---|
| `id` | integer, identity | primary key |
| `email` | text | not null; unique on `lower(email)` |
| `name` | text | not null |
| `password_hash` | text | not null (bcrypt; never the plain password) |
| `role` | text | not null; CHECK in (`STUDENT`, `TUTOR`) |
| `created_at` | timestamptz | not null, default `now()` |

There is no sign-up operation, so demo users come from a Knex seed file.

### `sessions`

| Column | Type | Rules |
|---|---|---|
| `id` | integer, identity | primary key |
| `tutor_id` | integer | not null; foreign key → `users.id` |
| `course` | text | not null; CHECK matches `^[A-Z]{3,4}[0-9]{3}$` |
| `topic` | text | not null; max 200 characters |
| `starts_at` | timestamptz | not null |
| `ends_at` | timestamptz | not null; CHECK `ends_at > starts_at` |
| `capacity` | smallint | not null; CHECK `capacity BETWEEN 1 AND 8` |
| `created_at` | timestamptz | not null, default `now()` |

Indexes: `starts_at` (listing upcoming sessions), `tutor_id` (tutor's own sessions).

Seats remaining is **not stored**. It is always `capacity` minus the number of
`CONFIRMED` bookings, so it can never drift out of sync.

### `bookings`

| Column | Type | Rules |
|---|---|---|
| `id` | integer, identity | primary key |
| `session_id` | integer | not null; foreign key → `sessions.id` |
| `student_id` | integer | not null; foreign key → `users.id` |
| `status` | text | not null; CHECK in (`CONFIRMED`, `CANCELLED`) |
| `note` | text | nullable; max 500 characters |
| `created_at` | timestamptz | not null, default `now()` |
| `cancelled_at` | timestamptz | nullable |

Extra rules:

- CHECK: `cancelled_at` is set if and only if `status = 'CANCELLED'`.
- **Partial unique index** on (`session_id`, `student_id`) `WHERE status = 'CONFIRMED'`:
  a student can hold only one confirmed seat per session, but can cancel and book again.
- Index on `student_id` (for `GET /me/bookings`).

Cancelling updates the row; bookings are never deleted.

### `outbox`

Created by `002_add_outbox`. One booking has exactly one confirmation row and
exactly one reminder row. The booking transaction inserts both. It does not
call Postbox.

| Column | Type | Rules |
|---|---|---|
| `id` | integer, identity | primary key. Later used as Postbox's idempotency key |
| `booking_id` | integer | not null; foreign key → `bookings.id`; deleting a booking deletes its email rows |
| `kind` | text | not null; CHECK in (`CONFIRMATION`, `REMINDER`) |
| `status` | text | not null; default `PENDING`; CHECK in (`PENDING`, `SENT`, `FAILED`) |
| `recipient_email` | text | not null |
| `subject` | text | not null |
| `body` | text | not null |
| `send_after` | timestamptz | not null. Confirmation: booking time. Reminder: 24 hours before `starts_at` |
| `correlation_id` | text | not null; the booking request's `X-Request-ID` |
| `attempts` | smallint | not null; default 0; CHECK `attempts >= 0` |
| `next_attempt_at` | timestamptz | nullable. Added by `003_add_outbox_retry`. Null means the next try can happen as soon as `send_after` has passed |
| `created_at` | timestamptz | not null, default `now()` |
| `sent_at` | timestamptz | nullable; set if and only if `status = 'SENT'` |

Unique on (`booking_id`, `kind`). Index on (`status`, `send_after`) for the
worker that sends due rows. The worker locks the row it takes (`FOR UPDATE SKIP LOCKED`)
and, after a failed try, sets `next_attempt_at` instead of sleeping.

### `idempotency_keys`

Created by `005_add_idempotency_keys`.

| Column | Type | Rules |
|---|---|---|
| `user_id` | integer | foreign key → `users.id` |
| `key` | uuid | the client's `Idempotency-Key` |
| `operation` | text | `createSession` or `createBooking` |
| `request_hash` | text | SHA-256 of the operation + path + body |
| `response_status` | smallint | nullable (filled before commit; see "Book a seat") |
| `response_body` | jsonb | nullable (filled before commit) |
| `created_at` | timestamptz | not null, default `now()` |

Primary key: (`user_id`, `key`), so keys are scoped per user.
Rows older than 24 hours are deleted by a periodic cleanup (added with the worker in November).

## Where each rule is enforced

| Rule | Service layer | Database guarantee |
|---|---|---|
| Never more confirmed bookings than `capacity` | Lock session row, count, then insert | — (the lock is the guarantee) |
| One confirmed seat per student per session | Checks first → `409 ALREADY_BOOKED` | Partial unique index |
| No overlapping bookings for one student | Lock student row, check overlap → `409 TIME_CONFLICT` | — (the lock is the guarantee) |
| Same key never does the work twice | Insert key in the booking's transaction | Primary key on (`user_id`, `key`) |
| Capacity 1–8, ends after it starts | Validation → `422` | CHECK constraints |
| Only tutors publish, only students book, owners only | Role and ownership checks | — |

## Transactions

All run at PostgreSQL's default isolation level (read committed). Correctness
comes from explicit row locks, not from a stricter isolation level.

**Lock order rule:** when a transaction locks more than one row, it always locks
the `sessions` row first, then the student's `users` row. A fixed order
prevents deadlocks.

### Book a seat (`POST /sessions/{id}/bookings`)

One transaction:

1. `INSERT` into `idempotency_keys` with the response columns still unset
   (they are filled in step 9).
   - If another transaction is inserting the same (`user_id`, `key`), Postgres
     makes this one **wait** until that one commits, then raises a
     duplicate-key error.
   - On a duplicate: roll back, read the stored row, and replay it. If its
     `request_hash` differs, return `422 IDEMPOTENCY_KEY_REUSED` instead.
2. `SELECT ... FOR UPDATE` the `sessions` row. Missing → `404 SESSION_NOT_FOUND`.
3. `SELECT ... FOR NO KEY UPDATE` the student's `users` row. Two bookings by
   the same student take turns here, so the overlap check in step 6 sees the
   other one. It is not `FOR UPDATE`: the key row from step 1 holds a
   foreign-key lock on this user row, and `FOR UPDATE` would wait on another
   booking's foreign-key lock while that booking waits on ours (a deadlock).
4. Session already started (`starts_at <= now()`) → `422 VALIDATION_FAILED`.
5. Student already has a `CONFIRMED` booking here → `409 ALREADY_BOOKED`.
6. Student has a `CONFIRMED` booking whose session overlaps
   (`other.starts_at < this.ends_at AND other.ends_at > this.starts_at`)
   → `409 TIME_CONFLICT`.
7. Count `CONFIRMED` bookings for the session. Count ≥ `capacity` → `409 SESSION_FULL`.
8. `INSERT` the booking. (From migration 002: also insert the confirmation
   and reminder rows into `outbox`, in the same transaction.)
9. Store the final status and body on the idempotency row, then `COMMIT`.

Error outcomes from steps 2–7 are also stored in step 9 and committed, so a
retry with the same key replays the same error.

The response columns are nullable only because step 1 inserts the row before
the outcome is known. Other transactions never see the `NULL`s, because the
row only becomes visible when it is committed after step 9.

### Cancel a booking (`DELETE /bookings/{id}`)

One transaction:

1. `SELECT ... FOR UPDATE` the booking row. Missing or not the caller's →
   `404 BOOKING_NOT_FOUND`.
2. Already `CANCELLED` → return it unchanged (`200`).
3. Session already started → `422 VALIDATION_FAILED`.
4. Set `status = 'CANCELLED'`, `cancelled_at = now()`, then `COMMIT`.

Cancelling does not need the session lock. A booking that runs at the same
moment either sees the seat as still taken (and may answer `SESSION_FULL`) or
sees it freed. Neither case can overbook, because cancelling only lowers the count.

The ownership check is in the service: someone else's booking gets the same
`404` as a missing one. A cancelled booking's emails are not sent (see below).

### Publish a session (`POST /sessions`)

One transaction: insert the idempotency key (same duplicate handling as booking),
insert the session, store the response, `COMMIT`. No contended resource is involved.

## Email status in responses

`confirmationEmail` and `reminderEmail` are the `status` of the booking's
two `outbox` rows. A new booking reports both as `PENDING`, because the
booking request only inserts the rows.

## Sending the email

A separate worker process reads `outbox` rows whose `send_after` has passed,
whose `next_attempt_at` is null or already due, and whose booking is still
`CONFIRMED`. A cancelled booking's emails stay `PENDING` and are never sent.
The booking status is checked in a subquery, so the worker locks only the
outbox row, never the booking. It locks that row, so a
second worker skips it. It calls Postbox with the outbox row id as the
idempotency key. Each call times out. A row is tried at most 3 times. After a
failed try the worker sets `next_attempt_at` (500 ms, then 1 s, with the
default settings) and moves on to the next email. After a timeout the worker
asks `GET /messages/{key}` before posting again, so a lost reply is not
emailed twice.

That increasing wait is the stability measure on the foreign call. It keeps a
struggling Postbox from being hit again immediately, and it never runs inside
the booking request. After the third failure the row is `FAILED`. The booking
stays `CONFIRMED`.
