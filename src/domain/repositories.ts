/*
What the service can ask the database for.
These are the questions. The SQL that answers them lives in the data source.
*/

import type { Session } from "./session.js";
import type { User } from "./user.js";

// --- Types -------------------------------------------------------------------

// A session that is scheduled to happen in the future.
export type ScheduledSession = {
  session: Session;
  tutorName: string;
};

// --- Repositories ------------------------------------------------------------

// A repository for users.
export interface UserRepository {
  findById(id: number): Promise<User | null>;
  passwordMatches(email: string, password: string): Promise<User | null>;
}

// A repository for sessions.
export interface SessionRepository {
  listUpcoming(now: Date, course?: string): Promise<ScheduledSession[]>;
  insert(session: Session): Promise<Session>;
}
