import { loadConfig } from "@tracepilot/config";
import { createLogger } from "@tracepilot/observability";
import { createWorkerRuntime } from "./runtime.js";

const config = loadConfig();
const logger = createLogger({
  service: "tracepilot-worker",
  level: config.LOG_LEVEL,
});

const worker = createWorkerRuntime({ config, logger });

async function main(): Promise<void> {
  await worker.start();
}

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "worker_shutting_down");
  await worker.stop();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

void main();
