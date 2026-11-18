/*
Adds an optional meeting link to sessions (contract v1.1).
The column is nullable, so every session saved before this migration
simply has no link, and v1.0 clients never need to send one.
*/

import type { Knex } from "knex";

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("sessions", (table) => {
    table.text("meeting_url");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("sessions", (table) => {
    table.dropColumn("meeting_url");
  });
}
