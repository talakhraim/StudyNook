/*
Loads a user row and hands back a User.
The password hash is not part of that object.
*/

import bcrypt from "bcryptjs";
import type { Knex } from "knex";
import { User, type Role } from "../domain/user.js";
import type { UserRepository } from "../domain/repositories.js";

// Used when the email is missing, so the check takes the same time either way.
const placeholderHash = "$2b$10$BHV50bdqgbRWs253kGRNXunoSNYwHZlymOvqnaGDafYhYuJPG4AGa";

// --- Row shapes --------------------------------------------------------------

// A row in the users table.
type UserRow = {
  id: number;
  email: string;
  name: string;
  role: string;
  password_hash: string;
};

// --- Queries -----------------------------------------------------------------

export class KnexUserRepository implements UserRepository {
  constructor(private readonly database: Knex) {}

  /**
   * Returns the user when the ID matches.
   * A wrong ID returns null.
   */
  async findById(id: number): Promise<User | null> {
    const row = await this.database<UserRow>("users").where({ id }).first();
    if (!row) {
      return null;
    }
    return new User(row.id, row.email, row.name, role(row.role)); // Form a user object from a row in the database.
  }

  /**
   * Returns the account when the email and password match.
   * A wrong email and a wrong password both return null.
   * POST /auth/token - Login a user and get a token
   */
  async passwordMatches(email: string, password: string): Promise<User | null> {
    const row = await this.database<UserRow>("users")
      .whereRaw("lower(email) = ?", [email.toLowerCase()])
      .first();
    const matches = await bcrypt.compare(password, row?.password_hash ?? placeholderHash);
    if (!row || !matches) {
      return null;
    }
    return new User(row.id, row.email, row.name, role(row.role));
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
