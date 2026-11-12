/*
GET /health/live and GET /health/ready.
Neither route needs a token. Live only checks that this process can answer.
Ready asks the database probe passed in from startup.
*/

import express, { type Response } from "express";
import { sendError } from "./http.js";

// --- Routes ------------------------------------------------------------------

export function createHealthRouter(databaseAcceptsTraffic: () => Promise<boolean>): express.Router {
  const router = express.Router();
  router.get("/live", (_request, response) => {
    response.status(200).json({ status: "live" });
  });
  router.get("/ready", (_request, response) => reportReady(databaseAcceptsTraffic, response));
  return router;
}

// --- Handlers ----------------------------------------------------------------

/**
 * Reports whether the database accepts a query.
 * A failure is 503 SERVICE_UNAVAILABLE, the same code the contract uses when
 * StudyNook cannot take traffic.
 */
async function reportReady(
  databaseAcceptsTraffic: () => Promise<boolean>,
  response: Response,
): Promise<void> {
  try {
    const ready = await databaseAcceptsTraffic();
    if (!ready) {
      sendError(response, 503, "SERVICE_UNAVAILABLE", "StudyNook cannot accept traffic right now.");
      return;
    }
    response.status(200).json({ status: "ready" });
  } catch {
    sendError(response, 503, "SERVICE_UNAVAILABLE", "StudyNook cannot accept traffic right now.");
  }
}
