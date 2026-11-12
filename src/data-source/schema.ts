import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Knex } from "knex";

function directory(name: string): string {
  return join(dirname(fileURLToPath(import.meta.url)), name);
}

export async function migrateLatest(database: Knex): Promise<void> {
  await database.migrate.latest({
    directory: directory("migrations"),
    loadExtensions: [".js"],
  });
}

export async function seedDemoAccounts(database: Knex): Promise<void> {
  await database.seed.run({
    directory: directory("seeds"),
    loadExtensions: [".js"],
  });
}
