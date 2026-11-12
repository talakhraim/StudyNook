import { loadConfig } from "../config.js";
import { createDatabase } from "./knex.js";
import { migrateLatest, seedDemoAccounts } from "./schema.js";

const config = loadConfig();
const database = createDatabase(config.databaseUrl);

try {
  await migrateLatest(database);
  await seedDemoAccounts(database);
} finally {
  await database.destroy();
}
