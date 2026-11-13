/*
Signs and reads access tokens.
The signing secret is passed in. It comes from the environment.
*/

import { SignJWT, jwtVerify } from "jose";
import type { Role } from "../domain/user.js";

export const accessTokenLifetimeSeconds = 3 * 60 * 60;

export type AccessCaller = {
  id: number;
  role: Role;
};

/**
 * Signs a token that carries the user id and role and expires in three hours.
 */
export async function signAccessToken(caller: AccessCaller, secret: string): Promise<string> {
  return new SignJWT({ role: caller.role })
    .setSubject(String(caller.id))
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${accessTokenLifetimeSeconds}s`)
    .sign(key(secret));
}

/**
 * Returns the caller inside a token. A missing, expired, forged, or
 * edited token returns null.
 */
export async function readAccessToken(token: string, secret: string): Promise<AccessCaller | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ["HS256"] });
    const id = Number(payload.sub);
    if (!Number.isInteger(id) || id < 1) {
      return null;
    }
    if (payload.role !== "STUDENT" && payload.role !== "TUTOR") {
      return null;
    }
    return { id, role: payload.role };
  } catch {
    return null;
  }
}

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}
