/*
Loads a user row and hands back a User.
The password hash is not part of that object.
*/

import type { Knex } from "knex";
import { User, type Role } from "../domain/user.js";
import type { UserRepository } from "../domain/repositories.js";

// --- Row shapes --------------------------------------------------------------

// A row in the users table.
type UserRow = {
  id: number;
  email: string;
  name: string;
  role: string;
};

// --- Queries -----------------------------------------------------------------

export class KnexUserRepository implements UserRepository {
  constructor(private readonly database: Knex) {}

  // Find a user by their ID.
  async findById(id: number): Promise<User | null> {
    const row = await this.database<UserRow>("users").where({ id }).first();
    if (!row) {
      return null;
    }
    return new User(row.id, row.email, row.name, role(row.role)); // Form a user object from a row in the database.
  }
}

// --- Row mapping -------------------------------------------------------------

// Convert a string role to a Role enum.
function role(value: string): Role {
  if (value === "STUDENT" || value === "TUTOR") {
    return value;
  }
  throw new Error(`Unknown role ${value}.`);
}
