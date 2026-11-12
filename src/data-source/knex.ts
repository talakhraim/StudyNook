import knex, { type Knex } from "knex";

export function createDatabase(databaseUrl: string): Knex {
  return knex({
    client: "pg",
    connection: databaseUrl,
  });
}
