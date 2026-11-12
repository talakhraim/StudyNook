/*
This code is the entry point for the application.
It loads the configuration, creates the database, and creates the server.
It then listens on the port and logs the message.
It then shuts down the server and the database safely.
*/

import { loadConfig } from "./config.js";
import { createDatabase, databaseAcceptsTraffic } from "./data-source/knex.js";
import { KnexSessionRepository } from "./data-source/session-repository.js";
import { migrateLatest } from "./data-source/setup.js";
import { KnexUserRepository } from "./data-source/user-repository.js";
import { createApp } from "./interface/app.js";
import { StudyNookService } from "./service/studynook.js";

const config = loadConfig();
const database = createDatabase(config.databaseUrl);

// Try to connect to the database + migrate the latest schema and if it fails, throw an error.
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

// Wire the database into the service, then hand that service to HTTP.
const studynook = new StudyNookService(
  new KnexUserRepository(database),
  new KnexSessionRepository(database),
);
const app = createApp(studynook, {
  jwtSecret: config.jwtSecret,
  databaseAcceptsTraffic: () => databaseAcceptsTraffic(database),
});
// Create the server and listen on the port.
const server = app.listen(config.port, () => {
  console.log(
    JSON.stringify({
      message: "listening",
      port: config.port,
      nodeEnv: config.nodeEnv,
    }),
  );
});

// Shutdown the server and the database safely.
async function shutdown(): Promise<void> {
  server.close();
  await database.destroy();
}

// Shutdown the server on docker stop.
process.on("SIGTERM", () => {
  void shutdown();
});
// Shutdown the server on Control-C.
process.on("SIGINT", () => {
  void shutdown();
});
