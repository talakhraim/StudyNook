/*
Adds the time of the next try to an outbox row.
The worker reads this instead of sleeping, so one slow email does not hold up the others,
and a restart keeps the wait.
*/

import type { Knex } from "knex";

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("outbox", (table) => {
    table.timestamp("next_attempt_at", { useTz: true });
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("outbox", (table) => {
    table.dropColumn("next_attempt_at");
  });
}
