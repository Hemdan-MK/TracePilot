import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import {
  InMemoryIdentityStore,
  InMemoryLogStore,
} from "@tracepilot/database";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../src/app.js";

function extractCookie(setCookieHeader: string[] | string | undefined): string {
  const first = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  if (!first) {
    throw new Error("Expected Set-Cookie header");
  }
  return first.split(";")[0] ?? "";
}

describe("Log ingestion API", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  async function setupUserAndWorkspace(
    app: ReturnType<typeof createApp>,
    email: string,
    wsName: string,
  ): Promise<{ cookie: string; workspaceId: string }> {
    const regRes = await request(app).post("/api/v1/auth/register").send({
      email,
      displayName: email.split("@")[0],
      password: "password-1234",
    });
    expect(regRes.status).toBe(201);
    const cookie = extractCookie(regRes.headers["set-cookie"]);

    const wsRes = await request(app)
      .post("/api/v1/workspaces")
      .set("Cookie", cookie)
      .send({ name: wsName });
    expect(wsRes.status).toBe(201);
    return { cookie, workspaceId: wsRes.body.workspace.id as string };
  }

  it("creates log sources, ingests & redacts logs, and queries with filters", async () => {
    const identityStore = new InMemoryIdentityStore();
    const logStore = new InMemoryLogStore();
    const app = createApp({ config, logger, identityStore, logStore });

    const alice = await setupUserAndWorkspace(
      app,
      "alice@example.com",
      "Alice WS",
    );

    const sourceRes = await request(app)
      .post("/api/v1/log-sources")
      .set("Cookie", alice.cookie)
      .send({
        workspaceId: alice.workspaceId,
        name: "Synthetic Checkout Logs",
        sourceType: "synthetic_upload",
      });
    expect(sourceRes.status).toBe(201);
    const sourceId = sourceRes.body.logSource.id as string;

    const uploadRes = await request(app)
      .post(`/api/v1/log-sources/${sourceId}/uploads`)
      .set("Cookie", alice.cookie)
      .send({
        sourceFile: "checkout.jsonl",
        content: [
          JSON.stringify({
            timestamp: "2026-12-01T10:00:00.000Z",
            level: "info",
            service: "checkout",
            traceId: "tr-1",
            message: "Request accepted",
          }),
          JSON.stringify({
            timestamp: "2026-12-01T10:05:00.000Z",
            level: "error",
            service: "billing",
            traceId: "tr-2",
            message: "Failed auth Bearer topsecret999",
          }),
        ].join("\n"),
      });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.ingestedCount).toBe(2);
    expect(uploadRes.body.redactedEventCount).toBe(1);
    expect(uploadRes.body.events[1].messageRedacted).not.toContain(
      "topsecret999",
    );
    expect(uploadRes.body.events[1].sourceLine).toBe(2);

    // Filter by severity & traceId
    const queryRes = await request(app)
      .get(`/api/v1/log-sources/${sourceId}/events`)
      .set("Cookie", alice.cookie)
      .query({
        severity: "error",
        traceId: "tr-2",
        from: "2026-12-01T10:02:00.000Z",
        to: "2026-12-01T10:10:00.000Z",
      });

    expect(queryRes.status).toBe(200);
    expect(queryRes.body.events).toHaveLength(1);
    expect(queryRes.body.events[0].service).toBe("billing");
    expect(queryRes.body.events[0].messageRedacted).toContain(
      "Bearer [REDACTED]",
    );
  });

  it("enforces workspace isolation and viewer read-only permissions on log sources", async () => {
    const identityStore = new InMemoryIdentityStore();
    const logStore = new InMemoryLogStore();
    const app = createApp({ config, logger, identityStore, logStore });

    const alice = await setupUserAndWorkspace(
      app,
      "alice@example.com",
      "Alice WS",
    );
    const bob = await setupUserAndWorkspace(app, "bob@example.com", "Bob WS");

    // Alice adds a viewer to her workspace
    const viewerReg = await request(app).post("/api/v1/auth/register").send({
      email: "viewer@example.com",
      displayName: "Viewer",
      password: "password-1234",
    });
    const viewerCookie = extractCookie(viewerReg.headers["set-cookie"]);
    await request(app)
      .post(`/api/v1/workspaces/${alice.workspaceId}/members`)
      .set("Cookie", alice.cookie)
      .send({ email: "viewer@example.com", role: "viewer" })
      .expect(201);

    // Alice creates log source
    const sourceRes = await request(app)
      .post("/api/v1/log-sources")
      .set("Cookie", alice.cookie)
      .send({ workspaceId: alice.workspaceId, name: "Alice Logs" })
      .expect(201);
    const sourceId = sourceRes.body.logSource.id as string;

    // Bob (another workspace) cannot list, upload, or query Alice's log source
    await request(app)
      .get("/api/v1/log-sources")
      .set("Cookie", bob.cookie)
      .query({ workspaceId: alice.workspaceId })
      .expect(403);

    await request(app)
      .post(`/api/v1/log-sources/${sourceId}/uploads`)
      .set("Cookie", bob.cookie)
      .send({ sourceFile: "x.log", content: "hi" })
      .expect(403);

    await request(app)
      .get(`/api/v1/log-sources/${sourceId}/events`)
      .set("Cookie", bob.cookie)
      .expect(403);

    // Viewer in Alice's workspace cannot create log sources or upload, but CAN query events
    await request(app)
      .post("/api/v1/log-sources")
      .set("Cookie", viewerCookie)
      .send({ workspaceId: alice.workspaceId, name: "Viewer Logs" })
      .expect(403);

    await request(app)
      .post(`/api/v1/log-sources/${sourceId}/uploads`)
      .set("Cookie", viewerCookie)
      .send({ sourceFile: "x.log", content: "hi" })
      .expect(403);

    await request(app)
      .get(`/api/v1/log-sources/${sourceId}/events`)
      .set("Cookie", viewerCookie)
      .expect(200);
  });
});
