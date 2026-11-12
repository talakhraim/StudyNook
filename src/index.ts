import { loadConfig } from "./config.js";
import { createDatabase } from "./data-source/knex.js";
import { createApp } from "./interface/app.js";

const config = loadConfig();
const database = createDatabase(config.databaseUrl);

try {
  await database.raw("select 1");
} catch (error) {
  console.error("database is not reachable");
  await database.destroy();
  throw error;
}

const server = createApp().listen(config.port, () => {
  console.log(
    JSON.stringify({
      message: "listening",
      port: config.port,
      nodeEnv: config.nodeEnv,
    }),
  );
});

async function shutdown(): Promise<void> {
  server.close();
  await database.destroy();
}

process.on("SIGTERM", () => {
  void shutdown();
});
process.on("SIGINT", () => {
  void shutdown();
});
