/*
The email worker process.
It reads the outbox and calls Postbox. The booking API does not wait for it.
*/

import { loadWorkerConfig } from "./config.js";
import { createDatabase } from "./data-source/knex.js";
import { KnexOutboxRepository } from "./data-source/outbox-repository.js";
import { forgetExpiredIdempotencyKeys } from "./data-source/session-repository.js";
import { migrateLatest } from "./data-source/setup.js";
import { EmailWorker } from "./worker/email-worker.js";
import { PostboxClient } from "./worker/postbox-client.js";

const config = loadWorkerConfig();
const database = createDatabase(config.databaseUrl);

try {
  await database.raw("select 1");
  await migrateLatest(database);
} catch (error) {
  console.error(
    JSON.stringify({
      message: "database is not reachable",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  await database.destroy();
  throw error;
}

const worker = new EmailWorker(new KnexOutboxRepository(database), new PostboxClient(config.emailServiceUrl, config.emailTimeoutMs), {
  maxAttempts: config.emailMaxAttempts,
  backoffMs: config.emailBackoffMs,
  pollMs: config.emailPollMs,
  purgeIdempotencyKeys: () => forgetExpiredIdempotencyKeys(database),
});

console.log(
  JSON.stringify({
    message: "worker listening",
    emailServiceUrl: config.emailServiceUrl,
    timeoutMs: config.emailTimeoutMs,
    maxAttempts: config.emailMaxAttempts,
    backoffMs: config.emailBackoffMs,
  }),
);

// Stop after the email already in progress. The database closes once that send has finished.
function requestShutdown(): void {
  worker.stop();
}

process.on("SIGTERM", requestShutdown);
process.on("SIGINT", requestShutdown);

try {
  await worker.start();
} finally {
  await database.destroy();
}
