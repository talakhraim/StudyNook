# StudyNook

**Company:** Nook Inc.
**Product:** StudyNook — a booking API for limited-capacity university tutoring sessions.
**Course:** SOEN 387 — Web-Based Enterprise Application Design, Fall 2026

## Founders

- Tala Khraim
- Jakson Rabinovich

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
| Contract validation | express-openapi-validator, Schemathesis |
| Packaging | Docker Compose |
| Test front end | React |

## Planned features

> Status: early development. This list describes the intended design and will be
> updated as features are implemented.

- Published OpenAPI contract for all operations
- Layered design: interface, domain/service, and data-source layers in separate modules
- Session seat booking protected against concurrent overbooking (pessimistic row locking)
- Idempotent state-changing operations
- JWT authentication with per-user authorization enforced in the service layer
- Asynchronous confirmation and reminder emails via an outbox table and background worker
- Failed reminders surfaced to the tutor for manual follow-up
- Ordered database migrations
- Health checks (liveness and readiness)
- Structured logs with correlation IDs
- Configuration from environment variables; no secrets in the repository

## Setup and run

Copy the example environment and replace every `CHANGE_ME`. The password in `DATABASE_URL` must match `POSTGRES_PASSWORD`. Never commit `.env`.

```bash
cp .env.example .env
docker compose up --build
```

That starts PostgreSQL 16 and the API. On startup the API applies Knex migrations, so an empty database gets `users`, `sessions`, and `bookings`. The API listens on http://localhost:8080. Compose sets `NODE_ENV=production` and does not set `DEBUG`. The process reads `DATABASE_URL`, `JWT_SECRET`, and the other settings from the environment. The image does not contain `.env`.

Demo accounts are not inserted automatically. With Postgres running and `.env` filled in:

```bash
npm run build
npm run seed
```

That adds one tutor, `tutor@studynook.test`, and thirty students, `student01@studynook.test` through `student30@studynook.test`. Every demo password is `studynook`, stored as a bcrypt hash. Running the seed again does nothing if any user already exists.

## Repository layout

```
src/index.ts            starts the process and checks the database
src/config.ts           reads configuration from the environment
src/interface/          HTTP handlers
src/domain/             business rules
src/service/            use cases
src/data-source/        database client
docker-compose.yml      Postgres and the API
openapi.yaml            the published contract
```
