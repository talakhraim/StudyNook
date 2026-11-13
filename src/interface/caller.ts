/*
Mkaes sure that the caller is authenticated before a protected route runs.
*/

import type { NextFunction, Request, Response } from "express";
import { sendError } from "./http.js";
import { readAccessToken } from "../service/tokens.js";

const unauthenticated = "Token is missing, expired or invalid.";

// This function is as middleware function that checks if the caller is authenticated.
export function requireCaller(jwtSecret: string) {
  // Returning the promise lets Express 5 send any failure to the error handler.
  return (request: Request, response: Response, next: NextFunction): Promise<void> =>
    check(jwtSecret, request, response, next);
}

// This function is used to check if the caller is authenticated.
async function check(
  jwtSecret: string,
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const token = bearerToken(request.header("authorization"));
  const caller = token === null ? null : await readAccessToken(token, jwtSecret);
  if (!caller) {
    sendError(response, 401, "UNAUTHENTICATED", unauthenticated);
    return;
  }
  response.locals.caller = caller;
  next();
}

// This function is used to extract the bearer token from the authorization header.
function bearerToken(header: string | undefined): string | null {
  if (!header) {
    return null;
  }
  const [scheme, token, extra] = header.split(" ");
  if (scheme !== "Bearer" || !token || extra !== undefined) {
    return null;
  }
  return token;
}
