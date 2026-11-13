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
  // If the --clear flag is passed, clear the database of demo accounts.
  if (clearing) {
    await clearDemoAccounts(database);

  } else { // If the --clear flag is not passed, migrate the latest schema and seed the database with demo accounts.
    await migrateLatest(database);
    await seedDemoAccounts(database);
  }
} finally {
  await database.destroy();
}
