/*
This code seeds the database with demo accounts.
It migrates the latest schema and seeds the database with demo accounts.
It then destroys the database connection.
*/

import { loadConfig } from "../config.js";
import { createDatabase } from "./knex.js";
import { clearDemoAccounts } from "./seeds/001_demo_accounts.js";
import { migrateLatest, seedDemoAccounts } from "./setup.js";

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const clearing = process.argv.includes("--clear");

try {
  if (clearing) {
    await clearDemoAccounts(database);
  } else {
    await migrateLatest(database);
    await seedDemoAccounts(database);
  }
} finally {
  await database.destroy();
}
