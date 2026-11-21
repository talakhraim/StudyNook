/*
Shows the worker sending one email and giving up on another.

  npm run email:demo

The API, Postbox, the worker, and the demo accounts must already be running.
One confirmation is accepted. Postbox is then told to refuse messages, and the
next confirmation becomes FAILED. That booking stays CONFIRMED.
*/

import { randomUUID } from "node:crypto";
import pg from "pg";

const api = process.env.API_URL ?? "http://localhost:8080";
const postbox = process.env.POSTBOX_URL ?? "http://localhost:9000";
const password = process.env.DEMO_PASSWORD ?? "studynook";
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required. Run npm run email:demo so .env is loaded.");
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

try {
  await setMode({ fail: false, delayMs: 0 });
  const tutor = await login("tutor@studynook.test");
  const student1 = await login("student01@studynook.test");
  const student2 = await login("student02@studynook.test");
  const sessionId = await publish(tutor);

  const first = await book(sessionId, student1, "sent-email");
  const sent = await waitFor(first.bookingId, "CONFIRMATION", "SENT");
  console.log(`booking ${first.bookingId} confirmation is SENT after ${sent.attempts} attempt(s)`);

  await setMode({ fail: true, delayMs: 0 });
  const second = await book(sessionId, student2, "failed-email");
  const failed = await waitFor(second.bookingId, "CONFIRMATION", "FAILED");
  const booking = await db.query("select status from bookings where id = $1", [second.bookingId]);
  const status = booking.rows[0]?.status;
  if (status !== "CONFIRMED") {
    throw new Error(`Booking ${second.bookingId} is ${status}. A failed email must leave the seat confirmed.`);
  }
  if (Number(failed.attempts) !== 3) {
    throw new Error(`Expected 3 attempts, got ${failed.attempts}.`);
  }
  console.log(`booking ${second.bookingId} confirmation is FAILED after ${failed.attempts} attempts, and the seat is still CONFIRMED`);
} finally {
  await setMode({ fail: false, delayMs: 0 }).catch(() => undefined);
  await db.end();
}

async function setMode(mode) {
  const response = await fetch(`${postbox}/postbox/mode`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(mode),
  });
  if (!response.ok) {
    throw new Error(`Could not set Postbox mode: ${response.status}. Is Postbox running on ${postbox}?`);
  }
}

async function login(email) {
  const answer = await post("/auth/token", { email, password });
  if (answer.status !== 200) {
    throw new Error(`Login failed for ${email}. Are the demo accounts seeded?`);
  }
  return answer.body.accessToken;
}

async function publish(token) {
  const startsAt = new Date(Date.now() + (30 + Math.floor(Math.random() * 600)) * 24 * 3600 * 1000);
  startsAt.setUTCMinutes(0, 0, 0);
  const published = await post(
    "/sessions",
    {
      course: "COMP352",
      topic: "Email worker proof",
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 3600 * 1000).toISOString(),
      capacity: 8,
    },
    token,
  );
  if (published.status !== 201) {
    throw new Error(`Could not publish a session: ${JSON.stringify(published.body)}`);
  }
  return published.body.id;
}

async function book(sessionId, token, correlationId) {
  const booked = await post(`/sessions/${sessionId}/bookings`, {}, token, correlationId);
  if (booked.status !== 201) {
    throw new Error(`Could not book a seat: ${JSON.stringify(booked.body)}`);
  }
  return { bookingId: booked.body.id };
}

async function waitFor(bookingId, kind, status) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const result = await db.query(
      "select status, attempts from outbox where booking_id = $1 and kind = $2",
      [bookingId, kind],
    );
    const row = result.rows[0];
    if (row?.status === status) {
      return row;
    }
    if (row?.status === "FAILED" && status !== "FAILED") {
      throw new Error(`Outbox row for booking ${bookingId} became FAILED while waiting for ${status}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `Outbox row for booking ${bookingId} did not become ${status}. Is the worker running? (npm run worker)`,
  );
}

async function post(path, body, token, correlationId) {
  const response = await fetch(api + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}`, "idempotency-key": randomUUID() } : {}),
      ...(correlationId ? { "x-request-id": correlationId } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
