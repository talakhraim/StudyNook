/*
This code creates an Express application.
It keeps the service on the app so a route can call a use case and write the HTTP response.
The root route is only a process check. It does not apply a business rule.
*/

import express from "express";
import type { StudyNookService } from "../service/studynook.js";

export function createApp(studynook: StudyNookService): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.locals.studynook = studynook;

  app.get("/", (_request, response) => {
    response.status(200).json({ service: "studynook" });
  });
  return app;
}
