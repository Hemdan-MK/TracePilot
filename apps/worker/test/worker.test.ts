import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "@tracepilot/config";
import type { DatabasePool } from "@tracepilot/database";
import { createLogger } from "@tracepilot/observability";
import { createWorkerRuntime } from "../src/runtime.js";

describe("Worker runtime", () => {
  it("starts, runs heartbeat check, and stops cleanly", async () => {
    const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
    const logger = createLogger({ service: "worker-test", level: "silent" });

    const mockPool = {
      query: vi.fn().mockResolvedValue({ rows: [{ exists: true }] }),
      end: vi.fn().mockResolvedValue(undefined),
    } as unknown as DatabasePool;

    const runtime = createWorkerRuntime({
      config,
      logger,
      pollIntervalMs: 60_000,
      pool: mockPool,
    });

    expect(runtime.isRunning()).toBe(false);
    await runtime.start();
    expect(runtime.isRunning()).toBe(true);
    expect(mockPool.query).toHaveBeenCalled();

    await runtime.stop();
    expect(runtime.isRunning()).toBe(false);
    expect(mockPool.end).toHaveBeenCalledTimes(1);
  });
});
