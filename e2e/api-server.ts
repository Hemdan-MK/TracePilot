import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "@tracepilot/config";
import {
  DeterministicLlmAdapter,
  GeminiLlmAdapter,
  OpenAiCompatibleLlmAdapter,
} from "@tracepilot/llm";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../apps/api/src/app.js";

if (process.env["USE_LIVE_LLM"] === "true") {
  const envPath = path.resolve(process.cwd(), ".env");
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

const apiPort = Number(process.env["PORT"] ?? "4000");
const webOrigin = process.env["WEB_ORIGIN"] ?? "http://localhost:5173";

const config = loadConfig({
  ...process.env,
  NODE_ENV: process.env["USE_LIVE_LLM"] === "true" ? "development" : "test",
  PORT: String(apiPort),
  WEB_ORIGIN: webOrigin,
  LOG_LEVEL: process.env["USE_LIVE_LLM"] === "true" ? "info" : "silent",
});

const logger = createLogger({
  service: "tracepilot-api",
  level: config.LOG_LEVEL,
});

const llmAdapter =
  process.env["USE_LIVE_LLM"] === "true" && config.LLM_API_KEY
    ? config.LLM_PROVIDER === "openai"
      ? new OpenAiCompatibleLlmAdapter({
          apiKey: config.LLM_API_KEY,
          model: config.LLM_MODEL ?? "gpt-4o-mini",
        })
      : new GeminiLlmAdapter({
          apiKey: config.LLM_API_KEY,
          model: config.LLM_MODEL ?? "gemini-3.5-flash-lite",
        })
    : new DeterministicLlmAdapter();

const app = createApp({
  config,
  logger,
  llmAdapter,
  checkDatabase: async () => ({
    status: "ok",
    details:
      process.env["USE_LIVE_LLM"] === "true"
        ? `in-memory + ${config.LLM_PROVIDER ?? "gemini"}`
        : "e2e-in-memory",
  }),
});

const server = app.listen(apiPort, () => {
  console.log(`TracePilot API listening on http://localhost:${apiPort}`);
});

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
