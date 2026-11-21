/*
Remembers one Idempotency-Key per user so a retried create or booking
returns the first result instead of doing the work again.
*/

import type { Knex } from "knex";

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("idempotency_keys", (table) => {
    table.integer("user_id").notNullable().references("id").inTable("users").onDelete("CASCADE");
    table.uuid("key").notNullable();
    table.text("operation").notNullable();
    table.text("request_hash").notNullable();
    table.smallint("response_status");
    table.jsonb("response_body");
    table.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.primary(["user_id", "key"]);
    table.check("operation in ('createSession', 'createBooking')", [], "idempotency_keys_operation");
    table.index("created_at", "idempotency_keys_created_at");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists("idempotency_keys");
}
