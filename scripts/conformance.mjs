/*
Conformance check (issue #2): does the running API keep the promises in openapi.yaml?

  npm run conformance                 (the API must be running, demo accounts seeded)
  API_URL=http://host:8080 npm run conformance
  CONTRACT=old-openapi.yaml npm run conformance   (check against an earlier contract version)

Logs in as the demo tutor and student01, then runs Schemathesis with
schemathesis.toml. Schemathesis must be installed: pip install schemathesis==4.33.4
Any extra arguments are passed to Schemathesis, for example:
  npm run conformance -- --max-examples 20
*/

import { spawnSync } from "node:child_process";

const api = process.env.API_URL ?? "http://localhost:8080";
const contract = process.env.CONTRACT ?? "openapi.yaml";
const password = process.env.DEMO_PASSWORD ?? "studynook";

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

const result = spawnSync(
  "schemathesis",
  ["--config-file", "schemathesis.toml", "run", contract, "--url", api, ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env: { ...process.env, TUTOR_TOKEN: tutorToken, STUDENT_TOKEN: studentToken },
  },
);

if (result.error) {
  console.error("Could not start Schemathesis. Install it with: pip install schemathesis==4.33.4");
  process.exit(1);
}
process.exit(result.status ?? 1);
