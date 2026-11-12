/*
A StudyNook account. The password hash stays in the database row.
*/

export type Role = "STUDENT" | "TUTOR";

// No special rules for a user object so can be created directly.
export class User {
  constructor(
    readonly id: number,
    readonly email: string,
    readonly name: string,
    readonly role: Role,
  ) {}
}
