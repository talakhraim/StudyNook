/*
This code creates a database connection using Knex.js.
It returns a Knex.js database connection object.
*/

import knex, { type Knex } from "knex";

// Creates a database connection using Knex.js.
export function createDatabase(databaseUrl: string): Knex {
  return knex({
    client: "pg", // Use the PostgreSQL client.
    connection: databaseUrl, // Use the database URL.
  });
}

/**
 * Returns whether Postgres answers a query thats run by health checks.
 * A connection error is a false result, so readiness can answer 503.
 */
export async function databaseAcceptsTraffic(database: Knex): Promise<boolean> {
  try {
    await database.raw("select 1");
    return true;
  } catch {
    return false;
  }
}
