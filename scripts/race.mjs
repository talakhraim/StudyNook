/*
The milestone proof for issue #4: no overbooking under concurrent requests.

  npm run race                      (the API must be running, demo accounts seeded)
  API_URL=http://host:8080 npm run race

Each round:
  1. The demo tutor publishes a fresh session with 8 seats.
  2. 30 different seeded students (student01 ... student30) book it at the same moment.
  3. We count the answers, and ask the API how many seats are left.

Correct result, every round: exactly 8 x 201, 22 x 409 SESSION_FULL, 0 seats left.
Without the row lock, several requests read "seats left" before anyone inserts,
so more than 8 would get 201 and seatsRemaining would go negative.
*/

import { randomUUID } from "node:crypto";

const api = process.env.API_URL ?? "http://localhost:8080";
const password = process.env.DEMO_PASSWORD ?? "studynook";
const students = 30;
const capacity = 8;
const rounds = 2;

async function post(path, body, token) {
  const response = await fetch(api + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}`, "idempotency-key": randomUUID() } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function login(email) {
  const answer = await post("/auth/token", { email, password });
  if (answer.status !== 200) {
    throw new Error(`Login failed for ${email}. Are the demo accounts seeded? (npm run seed)`);
  }
  return answer.body.accessToken;
}

async function round(number, tutorToken, studentTokens) {
  // A random future hour, so rounds and earlier runs never collide.
  const startsAt = new Date(Date.now() + (30 + Math.floor(Math.random() * 600)) * 24 * 3600 * 1000);
  startsAt.setUTCMinutes(0, 0, 0);
  const published = await post(
    "/sessions",
    {
      course: "COMP352",
      topic: `Race proof, round ${number}`,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 3600 * 1000).toISOString(),
      capacity,
    },
    tutorToken,
  );
  if (published.status !== 201) {
    throw new Error(`Could not publish a session: ${JSON.stringify(published.body)}`);
  }
  const sessionId = published.body.id;
  console.log(`\nRound ${number}: session ${sessionId} has ${capacity} seats. ${students} students book at once...`);

  // All 30 requests are sent before any answer comes back.
  const answers = await Promise.all(
    studentTokens.map((token) => post(`/sessions/${sessionId}/bookings`, {}, token)),
  );

  const tally = {};
  for (const answer of answers) {
    const label = answer.status === 201 ? "201 CONFIRMED" : `${answer.status} ${answer.body?.error?.code}`;
    tally[label] = (tally[label] ?? 0) + 1;
  }
  console.table(tally);

  // Ask the service itself what is left in that session.
  const listing = await fetch(`${api}/sessions?course=COMP352`, {
    headers: { authorization: `Bearer ${tutorToken}` },
  }).then((response) => response.json());
  const seatsRemaining = listing.items.find((session) => session.id === sessionId)?.seatsRemaining;

  const confirmed = tally["201 CONFIRMED"] ?? 0;
  const full = tally["409 SESSION_FULL"] ?? 0;
  const correct = confirmed === capacity && full === students - capacity && seatsRemaining === 0;
  console.log(`Confirmed: ${confirmed}   SESSION_FULL: ${full}   seatsRemaining: ${seatsRemaining}`);
  console.log(correct ? "PASS: never more bookings than seats." : "FAIL: the session was overbooked or answers were wrong.");
  return correct;
}

const tutorToken = await login("tutor@studynook.test");
const studentTokens = await Promise.all(
  Array.from({ length: students }, (_, index) => login(`student${String(index + 1).padStart(2, "0")}@studynook.test`)),
);

let allCorrect = true;
for (let number = 1; number <= rounds; number++) {
  allCorrect = (await round(number, tutorToken, studentTokens)) && allCorrect;
}
console.log(allCorrect ? `\nAll ${rounds} rounds correct.` : "\nAt least one round was wrong.");
process.exitCode = allCorrect ? 0 : 1;
