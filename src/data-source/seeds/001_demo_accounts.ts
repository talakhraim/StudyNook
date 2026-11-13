/*
This code seeds the database with demo accounts.
It inserts those accounts when they are missing, and can delete only those accounts.
*/

import bcrypt from "bcryptjs";
import type { Knex } from "knex";

const demoPassword = "studynook";
const tutorEmail = "tutor@studynook.test";

// Returns the emails of the demo accounts which are all the same except for the last two digits of the email (student01@studynook.test, student02@studynook.test, etc.).
export function demoEmails(): string[] {
  return [
    tutorEmail,
    ...Array.from({ length: 30 }, (_, index) => {
      const number = String(index + 1).padStart(2, "0");
      return `student${number}@studynook.test`;
    }),
  ];
}

// Seeds the database with demo accounts.
export async function seed(knex: Knex): Promise<void> {
  const emails = demoEmails();
  const present = new Set(
    await knex("users").whereIn("email", emails).pluck<string>("email"),
  );
  const passwordHash = bcrypt.hashSync(demoPassword, 10);
  const missing = emails
    .filter((email) => !present.has(email))
    .map((email) => ({
      email,
      name: email === tutorEmail ? "Sam Rivera" : `Student ${email.slice(7, 9)}`,
      password_hash: passwordHash,
      role: email === tutorEmail ? "TUTOR" : "STUDENT",
    }));

  if (missing.length === 0) {
    return;
  }

  await knex("users").insert(missing);
}

// Clears the database of demo accounts by getting rid of all bookings, then sessions, and finally users.
export async function clearDemoAccounts(knex: Knex): Promise<void> {
  const rows = await knex("users").whereIn("email", demoEmails()).select<{ id: number }[]>("id");
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) {
    return;
  }

  await knex.transaction(async (trx) => {
    await trx("bookings").whereIn("student_id", ids).delete();
    await trx("sessions")
      .whereIn("tutor_id", ids)
      .whereNotExists(function whereNoBookings() {
        this.select(trx.raw("1")).from("bookings").whereRaw("bookings.session_id = sessions.id");
      })
      .delete();
    await trx("users")
      .whereIn("id", ids)
      .whereNotExists(function whereNoSessions() {
        this.select(trx.raw("1")).from("sessions").whereRaw("sessions.tutor_id = users.id");
      })
      .delete();
  });
}
