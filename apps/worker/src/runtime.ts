import type { AppConfig } from "@tracepilot/config";
import type { DatabasePool } from "@tracepilot/database";
import {
  checkDatabaseHealth,
  closeDatabasePool,
  createDatabasePool,
} from "@tracepilot/database";
import type { Logger } from "@tracepilot/observability";

export interface WorkerRuntimeOptions {
  config: AppConfig;
  logger: Logger;
  pollIntervalMs?: number;
  pool?: DatabasePool;
}

export interface WorkerRuntime {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  isRunning: () => boolean;
}

export function createWorkerRuntime(
  options: WorkerRuntimeOptions,
): WorkerRuntime {
  const { config, logger, pollIntervalMs = 30_000 } = options;
  const pool = options.pool ?? createDatabasePool(config.DATABASE_URL);
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  async function heartbeat(): Promise<void> {
    const dbHealth = await checkDatabaseHealth(pool);
    logger.info(
      {
        databaseOk: dbHealth.ok,
        pgvectorEnabled: dbHealth.pgvectorEnabled,
      },
      "worker_heartbeat",
    );
  }

  return {
    async start(): Promise<void> {
      if (running) {
        return;
      }
      running = true;
      logger.info({ env: config.NODE_ENV }, "worker_started");
      await heartbeat();
      timer = setInterval(() => {
        void heartbeat();
      }, pollIntervalMs);
    },

    async stop(): Promise<void> {
      if (!running) {
        return;
      }
      running = false;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      await closeDatabasePool(pool);
      logger.info("worker_stopped");
    },

    isRunning(): boolean {
      return running;
    },
  };
}
