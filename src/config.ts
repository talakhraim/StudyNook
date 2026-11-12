/*
It reads the environment variables from the process.env object and validates them.
It then returns a Config object with the validated values.
The Config object is used to configure the application.
*/

export type NodeEnv = "development" | "production" | "test";

export type Config = {
  nodeEnv: NodeEnv;
  port: number;
  logLevel: string;
  databaseUrl: string;
  jwtSecret: string;
  emailServiceUrl: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const nodeEnv = readNodeEnv(env.NODE_ENV);
  // If the node environment is production and the DEBUG environment variable is set, throw an error.
  if (nodeEnv === "production" && env.DEBUG) {
    throw new Error("DEBUG must be unset when NODE_ENV is production");
  }

  // If the port is not an integer from 1 to 65535, throw an error.
  const port = Number(env.PORT ?? "8080");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer from 1 to 65535");
  }

  return {
    nodeEnv,
    port,
    logLevel: env.LOG_LEVEL ?? "info", // If the LOG_LEVEL environment variable is not set, set it to "info".
    databaseUrl: requiredSecret(env, "DATABASE_URL"),
    jwtSecret: requiredSecret(env, "JWT_SECRET"),
    emailServiceUrl: env.EMAIL_SERVICE_URL ?? "http://localhost:9000", // If the EMAIL_SERVICE_URL environment variable is not set, set it to "http://localhost:9000".
  };
}

// If the value is not one of the allowed values (development, production, test), throw an error.
function readNodeEnv(value: string | undefined): NodeEnv {
  if (value === "development" || value === "production" || value === "test") {
    return value;
  }
  throw new Error("NODE_ENV must be development, production, or test");
}

// If the value is not set or includes "CHANGE_ME" (from the .env.example file), throw an error.
function requiredSecret(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value || value.includes("CHANGE_ME")) {
    throw new Error(`${name} must be set in the environment. Copy .env.example to .env and replace CHANGE_ME.`);
  }
  return value;
}
