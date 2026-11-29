/*
Conformance check (issue #2): does the running API keep the promises in openapi.yaml?

  npm run conformance                 (the API must be running, demo accounts seeded)
  API_URL=http://host:8080 npm run conformance
  CONTRACT=old-openapi.yaml npm run conformance   (check against an earlier contract version)

Logs in as the demo tutor and student01, publishes one session that starts
in the future, then runs Schemathesis with schemathesis.toml. Booking is
aimed at that session. Schemathesis must be installed: pip install schemathesis==4.33.4
Any extra arguments are passed to Schemathesis, for example:
  npm run conformance -- --max-examples 20
*/

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { freeStart } from "./free-start.mjs";

const api = process.env.API_URL ?? "http://localhost:8080";
const contract = process.env.CONTRACT ?? "openapi.yaml";
const password = process.env.DEMO_PASSWORD ?? "studynook";

// One real, not-yet-started session. Random session ids are missing, and the
// resulting mix of 404 and 422 makes Schemathesis fail the run. It starts at an
// hour student01 is free, so booking it is never a TIME_CONFLICT.
async function publishFutureSession(token, studentToken) {
  const startsAt = await freeStart(api, [studentToken]);
  const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);
  const response = await fetch(`${api}/sessions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "idempotency-key": randomUUID(),
    },
    body: JSON.stringify({
      course: "COMP248",
      topic: "Conformance booking target",
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      capacity: 6,
    }),
  });
  if (response.status !== 201) {
    throw new Error(`Could not publish a session for the booking check (${response.status}).`);
  }
  return String((await response.json()).id);
}

async function login(email) {
  const response = await fetch(`${api}/auth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (response.status !== 200) {
    throw new Error(`Login failed for ${email}. Is the API running and are the demo accounts seeded?`);
  }
  return (await response.json()).accessToken;
}

const tutorToken = await login("tutor@studynook.test");
const studentToken = await login("student01@studynook.test");
const sessionId = await publishFutureSession(tutorToken, studentToken);

const result = spawnSync(
  "schemathesis",
  ["--config-file", "schemathesis.toml", "run", contract, "--url", api, ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      TUTOR_TOKEN: tutorToken,
      STUDENT_TOKEN: studentToken,
      SESSION_ID: sessionId,
      SCHEMATHESIS_HOOKS: "scripts/conformance_hooks.py",
    },
  },
);

if (result.error) {
  console.error("Could not start Schemathesis. Install it with: pip install schemathesis==4.33.4");
  process.exit(1);
}
process.exit(result.status ?? 1);
