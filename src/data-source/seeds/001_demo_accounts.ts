import bcrypt from "bcryptjs";
import type { Knex } from "knex";

const demoPassword = "studynook";

export async function seed(knex: Knex): Promise<void> {
  const existing = await knex("users").count<{ count: string }>("* as count").first();
  if (existing && Number(existing.count) > 0) {
    return;
  }

  const passwordHash = bcrypt.hashSync(demoPassword, 10);
  await knex("users").insert([
    {
      email: "tutor@studynook.test",
      name: "Sam Rivera",
      password_hash: passwordHash,
      role: "TUTOR",
    },
    ...Array.from({ length: 30 }, (_, index) => {
      const number = String(index + 1).padStart(2, "0");
      return {
        email: `student${number}@studynook.test`,
        name: `Student ${number}`,
        password_hash: passwordHash,
        role: "STUDENT",
      };
    }),
  ]);
}
