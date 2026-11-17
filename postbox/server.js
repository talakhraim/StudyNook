/*
Postbox is the fake email provider.
It has its own process and its own file of accepted messages.
StudyNook reaches it only over HTTP, and the booking request never does.
*/

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname } from "node:path";

// --- Setup -------------------------------------------------------------------

const port = Number(process.env.PORT ?? "9000");
const file = process.env.POSTBOX_FILE ?? "/data/messages.json";
// fail and delayMs start from the environment. POST /postbox/mode changes them
// while the process is running, so a demo can fail one email and accept the next.
let delayMs = Number(process.env.POSTBOX_DELAY_MS ?? "0");
let fail = process.env.POSTBOX_FAIL === "true";
const maxBodyBytes = 64 * 1024;

/** @type {Record<string, StoredMessage>} */
let messages = {};
// One save at a time, so two requests cannot overwrite each other's file.
let chain = Promise.resolve();

/**
 * @typedef {object} StoredMessage
 * @property {string} key
 * @property {string} to
 * @property {string} subject
 * @property {string} body
 * @property {string | null} correlationId
 * @property {string} payloadHash
 * @property {string} acceptedAt
 */

const server = createServer((request, response) => {
  void handle(request, response).catch((error) => {
    console.error(
      JSON.stringify({
        message: "unhandled error",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    send(response, 500, { error: { code: "INTERNAL_ERROR", message: "Postbox could not handle that request." } });
  });
});

await load();

server.listen(port, () => {
  console.log(JSON.stringify({ message: "listening", service: "postbox", port }));
});

// --- Routes ------------------------------------------------------------------

/**
 * @param {import("node:http").IncomingMessage} request
 * @param {import("node:http").ServerResponse} response
 */
async function handle(request, response) {
  const url = new URL(request.url ?? "/", "http://postbox");
  if (request.method === "GET" && url.pathname === "/postbox/health") {
    send(response, 200, { status: "live" });
    return;
  }
  if (request.method === "GET" && url.pathname === "/postbox/mode") {
    send(response, 200, { fail, delayMs });
    return;
  }
  if (request.method === "POST" && url.pathname === "/postbox/mode") {
    await setMode(request, response);
    return;
  }
  if (request.method === "GET" && url.pathname === "/") {
    send(response, 200, { service: "postbox" });
    return;
  }
  if (request.method === "GET" && url.pathname.startsWith("/messages/")) {
    const key = decodeURIComponent(url.pathname.slice("/messages/".length));
    await exclusive(async () => {
      const stored = messages[key];
      send(response, 200, stored ? acceptedBody(stored) : { accepted: false, key });
    });
    return;
  }
  if (request.method === "POST" && url.pathname === "/messages") {
    await postMessage(request, response);
    return;
  }
  send(response, 404, { error: { code: "NOT_FOUND", message: "No such operation." } });
}

// --- Accept a message --------------------------------------------------------

/**
 * Stores a message under its Idempotency-Key.
 * The same key and body returns the first accept. A different body is refused.
 * @param {import("node:http").IncomingMessage} request
 * @param {import("node:http").ServerResponse} response
 */
async function postMessage(request, response) {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string" || key.length === 0 || key.length > 200) {
    send(response, 400, {
      error: { code: "VALIDATION_FAILED", message: "Idempotency-Key is required." },
    });
    return;
  }

  const payload = await readJson(request);
  if (typeof payload === "string") {
    send(response, 400, { error: { code: "VALIDATION_FAILED", message: payload } });
    return;
  }

  if (fail) {
    send(response, 503, { error: { code: "SERVICE_UNAVAILABLE", message: "Postbox is refusing messages." } });
    return;
  }

  /** @type {{ status: number, body: unknown } | null} */
  let result = null;
  await exclusive(async () => {
    const hash = payloadHash(payload);
    const existing = messages[key];
    if (existing) {
      if (existing.payloadHash !== hash) {
        result = {
          status: 409,
          body: {
            error: {
              code: "IDEMPOTENCY_KEY_REUSED",
              message: "This Idempotency-Key was already used for a different message.",
            },
          },
        };
        return;
      }
      result = { status: 200, body: { ...acceptedBody(existing), replayed: true } };
      return;
    }

    /** @type {StoredMessage} */
    const stored = {
      key,
      to: payload.to,
      subject: payload.subject,
      body: payload.body,
      correlationId: payload.correlationId,
      payloadHash: hash,
      acceptedAt: new Date().toISOString(),
    };
    messages[key] = stored;
    await save();
    result = { status: 201, body: { ...acceptedBody(stored), replayed: false } };
  });
  if (!result) {
    return;
  }
  // The message is already stored. A slow reply lets the worker time out and
  // then find the same key with GET /messages/{key}.
  if (delayMs > 0 && result.status < 400) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  send(response, result.status, result.body);
}

/**
 * Turns failure and delay on or off without restarting Postbox.
 * @param {import("node:http").IncomingMessage} request
 * @param {import("node:http").ServerResponse} response
 */
async function setMode(request, response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      send(response, 400, { error: { code: "VALIDATION_FAILED", message: "Request body must be 64 KB or smaller." } });
      return;
    }
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    send(response, 400, { error: { code: "VALIDATION_FAILED", message: "Request body must be JSON." } });
    return;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    send(response, 400, { error: { code: "VALIDATION_FAILED", message: "Request body must be a mode object." } });
    return;
  }
  if (parsed.fail !== undefined && typeof parsed.fail !== "boolean") {
    send(response, 400, { error: { code: "VALIDATION_FAILED", message: "fail must be true or false." } });
    return;
  }
  if (parsed.delayMs !== undefined && (!Number.isInteger(parsed.delayMs) || parsed.delayMs < 0)) {
    send(response, 400, { error: { code: "VALIDATION_FAILED", message: "delayMs must be a whole number of milliseconds." } });
    return;
  }
  if (parsed.fail !== undefined) {
    fail = parsed.fail;
  }
  if (parsed.delayMs !== undefined) {
    delayMs = parsed.delayMs;
  }
  send(response, 200, { fail, delayMs });
}

/**
 * Reads a JSON message body, or returns an error string.
 * Anything over 64 KB is refused. Port 9000 is open to the host.
 * @param {import("node:http").IncomingMessage} request
 * @returns {Promise<{ to: string, subject: string, body: string, correlationId: string | null } | string>}
 */
async function readJson(request) {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maxBodyBytes) {
    return "Request body must be 64 KB or smaller.";
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      return "Request body must be 64 KB or smaller.";
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (raw.length === 0) {
    return "Request body must be a message object.";
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "Request body must be JSON.";
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return "Request body must be a message object.";
  }
  const { to, subject, body, correlationId } = parsed;
  if (typeof to !== "string" || typeof subject !== "string" || typeof body !== "string") {
    return "to, subject, and body are required strings.";
  }
  if (to.length === 0 || subject.length === 0 || body.length === 0) {
    return "to, subject, and body must not be empty.";
  }
  if (correlationId !== undefined && correlationId !== null && typeof correlationId !== "string") {
    return "correlationId must be a string.";
  }
  return { to, subject, body, correlationId: correlationId ?? null };
}

/** @param {StoredMessage} stored */
function acceptedBody(stored) {
  return {
    accepted: true,
    key: stored.key,
    to: stored.to,
    subject: stored.subject,
    body: stored.body,
    correlationId: stored.correlationId,
    acceptedAt: stored.acceptedAt,
  };
}

// Same key, different text: the hash differs and the second send is refused.
/** @param {{ to: string, subject: string, body: string, correlationId: string | null }} payload */
function payloadHash(payload) {
  const canonical = JSON.stringify({
    to: payload.to,
    subject: payload.subject,
    body: payload.body,
    correlationId: payload.correlationId,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

// --- One write at a time -----------------------------------------------------

/** @param {() => Promise<void>} work */
function exclusive(work) {
  const run = chain.then(work, work);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// --- Storage -----------------------------------------------------------------

// Loads the message file, or starts an empty one when this is the first run.
async function load() {
  await mkdir(dirname(file), { recursive: true });
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw);
    messages = parsed.messages ?? {};
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      messages = {};
      await save();
      return;
    }
    throw error;
  }
}

// Writes to a temp file and renames it, so a crash cannot leave a half-written file.
async function save() {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify({ messages }));
  await rename(temporary, file);
}

/**
 * @param {import("node:http").ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 */
function send(response, status, body) {
  if (response.headersSent) {
    return;
  }
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
