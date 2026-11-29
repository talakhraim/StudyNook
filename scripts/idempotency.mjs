/*
Issue #7: one Idempotency-Key creates one session or booking.

  npm run idempotency

The API must be running and the demo accounts seeded.
Sends the same key twice at the same time, replays it, rejects a different
body, and checks that a key older than 24 hours is dropped while a newer one stays.
*/

import { randomUUID } from "node:crypto";
import pg from "pg";
import { freeStart } from "./free-start.mjs";

const api = process.env.API_URL ?? "http://localhost:8080";
const password = process.env.DEMO_PASSWORD ?? "studynook";
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required. Run npm run idempotency so .env is loaded.");
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

try {
  const tutor = await login("tutor@studynook.test");
  const student = await login("student01@studynook.test");
  const tutorId = await userId("tutor@studynook.test");
  const started = await db.query("select now() as started");
  const since = started.rows[0].started;

  const missing = await fetch(`${api}/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${tutor}` },
    body: JSON.stringify(sessionBody("missing key")),
  });
  const missingBody = await missing.json();
  expect(missing.status === 422 && missingBody.error?.code === "VALIDATION_FAILED", "a missing key is rejected");

  const key = randomUUID();
  const body = sessionBody("same key twice");
  const [first, second] = await Promise.all([post("/sessions", body, tutor, key), post("/sessions", body, tutor, key)]);
  expect(first.status === 201 && second.status === 201, "both simultaneous creates succeed");
  expect(first.body.id === second.body.id, "both creates return the same session");
  expect(replays(first, second) === 1, "exactly one of the simultaneous creates is a replay");
  expect(await countSince("sessions", "topic", body.topic, since) === 1, "the simultaneous creates stored one session");

  const replay = await post("/sessions", body, tutor, key);
  expect(replay.status === 201 && replay.replayed && replay.body.id === first.body.id, "a later retry replays the session");
  expect(await countSince("sessions", "topic", body.topic, since) === 1, "the retry did not create a second session");

  const reused = await post("/sessions", sessionBody("different body"), tutor, key);
  expect(
    reused.status === 422 && reused.body.error?.code === "IDEMPOTENCY_KEY_REUSED" && !reused.replayed,
    "the same key with a different body is rejected",
  );

  const published = await post("/sessions", sessionBody("booking target", await freeStart(api, [student])), tutor);
  const bookingKey = randomUUID();
  const [booked, bookedAgain] = await Promise.all([
    post(`/sessions/${published.body.id}/bookings`, {}, student, bookingKey),
    post(`/sessions/${published.body.id}/bookings`, {}, student, bookingKey),
  ]);
  expect(booked.status === 201 && bookedAgain.status === 201, "both simultaneous bookings succeed");
  expect(booked.body.id === bookedAgain.body.id, "both bookings return the same seat");
  expect(replays(booked, bookedAgain) === 1, "exactly one of the simultaneous bookings is a replay");
  expect(await count("bookings", "session_id", published.body.id) === 1, "the simultaneous bookings stored one seat");

  const stale = randomUUID();
  const recent = randomUUID();
  await db.query(
    `insert into idempotency_keys (user_id, key, operation, request_hash, response_status, response_body, created_at)
     values ($1, $2, 'createSession', 'stale', 201, '{"id":0}'::jsonb, now() - interval '25 hours'),
            ($1, $3, 'createSession', 'recent', 201, '{"id":0}'::jsonb, now() - interval '23 hours')`,
    [tutorId, stale, recent],
  );
  const renewed = await post("/sessions", sessionBody("after expiry"), tutor, stale);
  expect(renewed.status === 201 && !renewed.replayed, "a key older than 24 hours starts a new attempt");
  const leftover = await db.query("select request_hash from idempotency_keys where key = $1", [stale]);
  expect(leftover.rows.length === 1 && leftover.rows[0].request_hash !== "stale", "the expired key was replaced");
  const kept = await db.query("select request_hash from idempotency_keys where key = $1", [recent]);
  expect(kept.rows.length === 1 && kept.rows[0].request_hash === "recent", "a key younger than 24 hours is kept");

  console.log("idempotency: one record per key, and keys older than 24 hours are cleared");
} finally {
  await db.end();
}

// Only the booked session needs a free hour. The others are never booked.
function sessionBody(topic, startsAt = randomFutureHour()) {
  return {
    course: "COMP352",
    topic,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 3600 * 1000).toISOString(),
    capacity: 6,
  };
}

function randomFutureHour() {
  const startsAt = new Date(Date.now() + (40 + Math.floor(Math.random() * 500)) * 24 * 3600 * 1000);
  startsAt.setUTCMinutes(0, 0, 0);
  return startsAt;
}

async function post(path, body, token, key = randomUUID()) {
  const response = await fetch(api + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "idempotency-key": key,
    },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    replayed: response.headers.get("idempotency-replayed") === "true",
    body: await response.json(),
  };
}

async function login(email) {
  const answer = await post("/auth/token", { email, password });
  if (answer.status !== 200) {
    throw new Error(`Login failed for ${email}. Are the demo accounts seeded?`);
  }
  return answer.body.accessToken;
}

async function userId(email) {
  const result = await db.query("select id from users where email = $1", [email]);
  if (!result.rows[0]) {
    throw new Error(`No user ${email}.`);
  }
  return result.rows[0].id;
}

async function count(table, column, value) {
  const result = await db.query(`select count(*)::int as n from ${table} where ${column} = $1`, [value]);
  return result.rows[0].n;
}

async function countSince(table, column, value, since) {
  const result = await db.query(
    `select count(*)::int as n from ${table} where ${column} = $1 and created_at >= $2`,
    [value, since],
  );
  return result.rows[0].n;
}

function replays(left, right) {
  return Number(left.replayed) + Number(right.replayed);
}

function expect(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}
