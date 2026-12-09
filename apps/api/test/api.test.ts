import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../src/app.js";

describe("API skeleton", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  it("returns 200 on GET /api/v1/health with generated x-request-id", async () => {
    const app = createApp({
      config,
      logger,
      checkDatabase: async () => ({ status: "ok", details: "pgvector enabled" }),
    });

    const response = await request(app).get("/api/v1/health");
    expect(response.status).toBe(200);
    expect(response.headers["x-request-id"]).toBeTruthy();
    expect(response.body.status).toBe("ok");
    expect(response.body.service).toBe("tracepilot-api");
    expect(response.body.requestId).toBe(response.headers["x-request-id"]);
    expect(response.body.dependencies.database.status).toBe("ok");
  });

  it("preserves valid incoming x-request-id", async () => {
    const app = createApp({ config, logger });

    const response = await request(app)
      .get("/api/v1/health")
      .set("x-request-id", "trace-req-42");

    expect(response.status).toBe(200);
    expect(response.headers["x-request-id"]).toBe("trace-req-42");
    expect(response.body.requestId).toBe("trace-req-42");
  });

  it("returns 503 degraded when database is down", async () => {
    const app = createApp({
      config,
      logger,
      checkDatabase: async () => ({ status: "down", details: "connection refused" }),
    });

    const response = await request(app).get("/api/v1/health");
    expect(response.status).toBe(503);
    expect(response.body.status).toBe("degraded");
  });

  it("returns structured 404 error envelope for unknown routes", async () => {
    const app = createApp({ config, logger });

    const response = await request(app).get("/api/v1/unknown-route");
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(response.body.error.requestId).toBeTruthy();
  });
});
