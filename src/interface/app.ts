/*
This code creates an Express application.
It disables the X-Powered-By header and defines the root endpoint.
It returns the Express application.
*/

import express from "express";

export function createApp(): express.Express {
  const app = express();
  app.disable("x-powered-by"); // Disable the X-Powered-By header.
 
  // Define the root endpoint.
  app.get("/", (_request, response) => {
    response.status(200).json({ service: "studynook" });
  });
  return app;
}
