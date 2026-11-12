import express from "express";

export function createApp(): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.get("/", (_request, response) => {
    response.status(200).json({ service: "studynook" });
  });
  return app;
}
