/*
This code creates a database connection using Knex.js.
It returns a Knex.js database connection object.
*/

import knex, { type Knex } from "knex";

export function createDatabase(databaseUrl: string): Knex {
  return knex({
    client: "pg", // Use the PostgreSQL client.
    connection: databaseUrl, // Use the database URL.
  });
}
