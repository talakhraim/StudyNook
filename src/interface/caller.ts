/*
Checks the bearer token before a protected route runs.
A missing or invalid token never reaches the handler.
*/

import type { NextFunction, Request, Response } from "express";
import { sendError } from "./http.js";
import { readAccessToken } from "../service/tokens.js";

const unauthenticated = "Token is missing, expired or invalid.";

export function requireCaller(jwtSecret: string) {
  // Returning the promise lets Express 5 send any failure to the error handler.
  return (request: Request, response: Response, next: NextFunction): Promise<void> =>
    check(jwtSecret, request, response, next);
}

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
