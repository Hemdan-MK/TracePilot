import { loadConfig } from "@tracepilot/config";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../apps/api/src/app.js";

const config = loadConfig({
  NODE_ENV: "test",
  PORT: "4000",
  WEB_ORIGIN: "http://localhost:5173",
  LOG_LEVEL: "silent",
});

const logger = createLogger({
  service: "tracepilot-e2e-api",
  level: "silent",
});

const app = createApp({
  config,
  logger,
  checkDatabase: async () => ({
    status: "ok",
    details: "e2e-in-memory",
  }),
});

const server = app.listen(4000, () => {
  console.log("TracePilot E2E API listening on http://localhost:4000");
});

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
