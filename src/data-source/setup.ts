/*
This code sets up the database by migrating the latest schema and seeding the database with demo accounts.
It returns the database connection.
*/
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Knex } from "knex";

// Get the directory of the migrations and seeds.
function directory(name: string): string {
  return join(dirname(fileURLToPath(import.meta.url)), name);
}

// Migrate the latest schema.
export async function migrateLatest(database: Knex): Promise<void> {
  await database.migrate.latest({
    directory: directory("migrations"),
    loadExtensions: [".js"],
  });
}

// Seed the database with demo accounts.
export async function seedDemoAccounts(database: Knex): Promise<void> {
  await database.seed.run({
    directory: directory("seeds"),
    loadExtensions: [".js"],
  });
}
