# StudyNook

**Company:** Nook Inc.
**Product:** StudyNook — a booking API for limited-capacity university tutoring sessions.
**Course:** SOEN 387 — Web-Based Enterprise Application Design, Fall 2026

## Founders

- Tala Khraim
- Jakson Rabinovitch

## What StudyNook does

StudyNook is a back-end service that other programs (a campus portal, a tutoring
centre's app, our test front end) call over HTTP to publish tutoring sessions and
book seats in them. Each session has a fixed number of seats, so two students
booking the last seat at the same moment is a real conflict the service must
handle correctly. No session is ever overbooked.

## Tech stack

| Concern | Choice |
|---|---|
| Language / runtime | TypeScript on Node.js |
| Web framework | Express 5 |
| Database | PostgreSQL 16 |
| Query builder / migrations | Knex |
| Contract | OpenAPI 3.x (`openapi.yaml`) |
| Contract check | Schemathesis against the running API |
| Packaging | Docker Compose |
| Test front end | React |

## Features

- Published OpenAPI contract for all operations
- Contract v1.1: an optional `meetingUrl` (https link) on sessions, added without breaking v1.0 clients
- Layered design: interface, domain/service, and data-source layers in separate modules
- Session seat booking protected against concurrent overbooking (pessimistic row locking)
- One student cannot hold two overlapping bookings (`409 TIME_CONFLICT`)
- `Idempotency-Key` on publishing a session and booking a seat; cancelling is idempotent
- JWT authentication with per-user authorization enforced in the service layer
- Asynchronous confirmation and reminder emails via an outbox table and background worker
- A timeout with retry and exponential backoff on every email call
- Failed emails shown on the tutor's roster for manual follow-up
- Ordered database migrations
- Health checks (liveness and readiness)
- Structured logs with correlation IDs
- Configuration from environment variables; no secrets in the repository

## Setup and run

Copy the example environment and replace every `CHANGE_ME`. The password in `DATABASE_URL` must match `POSTGRES_PASSWORD`. Never commit `.env`.

```bash
cp .env.example .env
```

### Run everything in Docker

```bash
docker compose up --build
```

That starts PostgreSQL 16, the API, Postbox, and the email worker. On startup the API applies Knex migrations, so an empty database gets `users`, `sessions`, `bookings`, and `outbox`. The API listens on http://localhost:8080. Postbox listens on http://localhost:9000 and keeps accepted messages in its own volume. Booking writes the outbox rows and returns. The worker sends them later. A stopped or slow Postbox does not change the booking. Compose sets `NODE_ENV=production` and does not set `DEBUG`. The image does not contain `.env`.

### Run the API locally

Start only Postgres, then run the Node process on your machine. The API reads `DATABASE_URL` from `.env` and connects to `localhost:5432`.

```bash
docker compose up postgres -d
npm run build
node --env-file=.env dist/index.js
```

The log says `"nodeEnv":"development"`. Each request then adds one JSON line with its correlation id, method, path, and status. `curl http://localhost:8080/` returns `{"service":"studynook"}`. `curl http://localhost:8080/health/live` reports the process, and `curl http://localhost:8080/health/ready` reports whether Postgres accepts a query. Open http://localhost:8080/docs to send the operations from the browser, or http://localhost:8080/ui/ for the test page. `npm start` does not load `.env`, so use the `node --env-file` command above.

Start Postbox and the worker in two more terminals when you want the emails to leave the outbox:

```bash
POSTBOX_FILE=./postbox-data/messages.json node postbox/server.js
npm run worker
```

The worker calls Postbox with a timeout and up to 3 attempts. The wait doubles after each failure. That is the stability measure on the foreign call: a slow or down Postbox is not called again immediately, and the booking request never waits on it. After the last failure the email is `FAILED` and the booking stays `CONFIRMED`.

```bash
npm run email:demo
```

That books two seats. The first confirmation is sent. Postbox is then told to refuse messages, and the second confirmation becomes `FAILED` while the booking stays `CONFIRMED`. The API, Postbox, the worker, and the demo accounts all have to be running.

### Seed the demo accounts

Demo accounts are not inserted automatically. With Postgres running:

```bash
npm run build
npm run seed
```

That adds one tutor, `tutor@studynook.test`, and thirty students, `student01@studynook.test` through `student30@studynook.test`. Every demo password is `studynook`, stored as a bcrypt hash. Accounts that are already there are left alone. Any other email is never inserted or deleted.

To remove only those demo accounts:

```bash
npm run build
npm run seed:clear
```

That deletes the demo users and their own bookings. A session published by the demo tutor is deleted only when nobody else is still booked in it. Accounts you created under any other email stay. Run `npm run seed` again afterwards to start a demo from a clean slate.

### Use the test page

With the API running and the demo accounts seeded, open http://localhost:8080/ui/ and log in with a demo account. A student can list sessions, book a seat, and see or cancel their own bookings. The tutor can publish a session and see each session's roster with both email statuses. Start Postbox and the worker to see the emails change from `PENDING` to `SENT` or `FAILED`.

The page is one React file, `ui/app.js`, served by the API. It calls the same operations as any other client. It only decides which buttons to show: every rule is checked by the API, and the last answer, with its `X-Request-ID`, is shown at the bottom of the page.

### Prove there is no overbooking

With the API running and the demo accounts seeded:

```bash
npm run race
```

Each of two rounds publishes a fresh 8-seat session and has all 30 demo students book it at the same moment. The correct result, every round, is exactly 8 `201` answers, 22 `409 SESSION_FULL` answers, and `seatsRemaining: 0`. The script exits with an error if a session is ever overbooked. Use `API_URL=http://host:port npm run race` for an API that is not on `localhost:8080`.

Booking is protected by pessimistic row locking: one transaction locks the session row (`SELECT ... FOR UPDATE`), then the student's row (`FOR NO KEY UPDATE`), counts the confirmed bookings, and only then inserts. See `reserveSeat` in `src/data-source/session-repository.ts`.

### Check the API against the contract

With the API running and the demo accounts seeded:

```bash
pip install schemathesis==4.33.4
npm run conformance
```

Schemathesis sends generated requests to the running API and checks that every answer matches `openapi.yaml`: status codes, headers, and body schemas, including the error shape. `scripts/conformance.mjs` logs in as the demo tutor and `student01`, so publishing and the roster are tested as a tutor, and booking, cancelling, and listing your own bookings as a student.

To show that v1.0 clients still work after contract v1.1, run the v1.0 contract, unchanged, against the current API. The Git tag `contract-v1.0` marks it:

```bash
git show contract-v1.0:openapi.yaml > /tmp/openapi-v1.0.yaml
CONTRACT=/tmp/openapi-v1.0.yaml npm run conformance
```

### Checks

GitHub Actions runs four jobs on every pull request and on `main`: the TypeScript build and the Docker image, `/health/live` and `/health/ready` against Postgres, `npm run race` followed by `npm run idempotency`, and `npm run conformance`. The conformance job checks the API against both the current contract and the v1.0 contract, and keeps both outputs as the `conformance-report` artifact.

## Repository layout

```
src/index.ts            starts the process and checks the database
src/config.ts           reads configuration from the environment
src/interface/          HTTP. A handler calls a service method and writes the response.
src/domain/             Session and booking rules. No Express and no Knex.
src/service/            Use cases. Returns a value or a code, never an HTTP status.
src/data-source/        Knex client, migrations, and repositories that rebuild domain objects.
src/worker.ts           sends due outbox rows to Postbox
docker-compose.yml      Postgres, the API, Postbox, and the email worker
postbox/                the fake email service, its own container and storage
openapi.yaml            the published contract
ui/                     the test page, served at /ui
```
