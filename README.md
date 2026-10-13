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

> To be completed once the service is runnable. The target is a single documented
> command using Docker Compose.

1. Clone the repository.
2. Copy `.env.example` to `.env` and fill in real values. Never commit `.env`.
3. _Run instructions coming soon._

## Repository layout

_To be documented as the project structure is created._
