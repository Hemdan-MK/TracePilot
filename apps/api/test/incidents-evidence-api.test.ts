import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import {
  InMemoryIdentityStore,
  InMemoryIncidentStore,
  InMemoryLogStore,
  InMemoryRepositoryStore,
} from "@tracepilot/database";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../src/app.js";

function extractCookie(setCookieHeader: string[] | string | undefined): string {
  const first = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  return (first ?? "").split(";")[0] ?? "";
}

describe("Incidents and evidence bundle API", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  it("creates an incident, builds a provenance-backed evidence bundle, and enforces workspace isolation", async () => {
    const identityStore = new InMemoryIdentityStore();
    const logStore = new InMemoryLogStore();
    const repositoryStore = new InMemoryRepositoryStore();
    const incidentStore = new InMemoryIncidentStore();
    const app = createApp({
      config,
      logger,
      identityStore,
      logStore,
      repositoryStore,
      incidentStore,
    });

    // Register Alice & Bob
    const aliceReg = await request(app).post("/api/v1/auth/register").send({
      email: "alice@example.com",
      displayName: "Alice",
      password: "password-1234",
    });
    const aliceCookie = extractCookie(aliceReg.headers["set-cookie"]);
    const aliceWs = await request(app)
      .post("/api/v1/workspaces")
      .set("Cookie", aliceCookie)
      .send({ name: "Alice WS" });
    const aliceWsId = aliceWs.body.workspace.id as string;

    const bobReg = await request(app).post("/api/v1/auth/register").send({
      email: "bob@example.com",
      displayName: "Bob",
      password: "password-1234",
    });
    const bobCookie = extractCookie(bobReg.headers["set-cookie"]);

    // Connect, select, and index repo
    const startRes = await request(app)
      .get("/api/v1/connections/github/start")
      .set("Cookie", aliceCookie)
      .query({ workspaceId: aliceWsId })
      .expect(200);

    const cbRes = await request(app)
      .get("/api/v1/connections/github/callback")
      .set("Cookie", aliceCookie)
      .query({ code: "code-1", state: startRes.body.state })
      .expect(201);
    const repoId = cbRes.body.repositories[0].id as string;

    await request(app)
      .post(`/api/v1/repositories/${repoId}/select`)
      .set("Cookie", aliceCookie)
      .send({ selected: true })
      .expect(200);

    await request(app)
      .post(`/api/v1/repositories/${repoId}/index`)
      .set("Cookie", aliceCookie)
      .send({})
      .expect(200);

    // Create & upload logs
    const srcRes = await request(app)
      .post("/api/v1/log-sources")
      .set("Cookie", aliceCookie)
      .send({ workspaceId: aliceWsId, name: "Checkout Logs" })
      .expect(201);
    const logSourceId = srcRes.body.logSource.id as string;

    await request(app)
      .post(`/api/v1/log-sources/${logSourceId}/uploads`)
      .set("Cookie", aliceCookie)
      .send({
        sourceFile: "checkout.jsonl",
        content: JSON.stringify({
          timestamp: "2026-12-01T10:01:00.000Z",
          level: "error",
          service: "checkout",
          traceId: "tr-77",
          message: "authorizePayment threw Amount must be positive",
        }),
      })
      .expect(201);

    // Create incident
    const incRes = await request(app)
      .post("/api/v1/incidents")
      .set("Cookie", aliceCookie)
      .send({
        workspaceId: aliceWsId,
        title: "Payment authorization error",
        description: "Why did authorizePayment fail for order?",
        repositoryId: repoId,
        logSourceId,
        timeFrom: "2026-12-01T09:55:00.000Z",
        timeTo: "2026-12-01T10:10:00.000Z",
      })
      .expect(201);
    const incidentId = incRes.body.incident.id as string;

    // Build evidence bundle
    const bundleRes = await request(app)
      .post(`/api/v1/incidents/${incidentId}/evidence-bundle`)
      .set("Cookie", aliceCookie)
      .send({})
      .expect(200);

    expect(bundleRes.body.bundle.retrievalStats.logEventCount).toBe(1);
    expect(
      bundleRes.body.bundle.retrievalStats.codeChunkCount,
    ).toBeGreaterThanOrEqual(1);
    expect(
      bundleRes.body.bundle.items.some(
        (i: { filePath: string }) => i.filePath === "src/payment.ts",
      ),
    ).toBe(true);

    // Bob cannot access Alice's incident or build its evidence bundle
    await request(app)
      .get(`/api/v1/incidents/${incidentId}`)
      .set("Cookie", bobCookie)
      .expect(403);

    await request(app)
      .post(`/api/v1/incidents/${incidentId}/evidence-bundle`)
      .set("Cookie", bobCookie)
      .send({})
      .expect(403);
  });
});
