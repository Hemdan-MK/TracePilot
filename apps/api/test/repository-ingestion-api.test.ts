import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import {
  InMemoryIdentityStore,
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

describe("Repository ingestion API", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  async function setupUserAndWorkspace(
    app: ReturnType<typeof createApp>,
    email: string,
    wsName: string,
  ): Promise<{ cookie: string; workspaceId: string }> {
    const reg = await request(app).post("/api/v1/auth/register").send({
      email,
      displayName: email.split("@")[0],
      password: "password-1234",
    });
    const cookie = extractCookie(reg.headers["set-cookie"]);
    const ws = await request(app)
      .post("/api/v1/workspaces")
      .set("Cookie", cookie)
      .send({ name: wsName });
    return { cookie, workspaceId: ws.body.workspace.id as string };
  }

  it("connects GitHub, selects repository, indexes at fixed commit SHA, and retrieves snippets with provenance", async () => {
    const identityStore = new InMemoryIdentityStore();
    const repositoryStore = new InMemoryRepositoryStore();
    const app = createApp({ config, logger, identityStore, repositoryStore });

    const alice = await setupUserAndWorkspace(
      app,
      "alice@example.com",
      "Alice WS",
    );

    const startRes = await request(app)
      .get("/api/v1/connections/github/start")
      .set("Cookie", alice.cookie)
      .query({ workspaceId: alice.workspaceId })
      .expect(200);

    const state = startRes.body.state as string;
    expect(startRes.body.authorizeUrl).toContain("github.com");

    const cbRes = await request(app)
      .get("/api/v1/connections/github/callback")
      .set("Cookie", alice.cookie)
      .query({ code: "oauth-code-1", state })
      .expect(201);

    // Raw token or encrypted credential reference must never be exposed
    expect(cbRes.body.connection.encryptedCredentialReference).toBeUndefined();
    expect(JSON.stringify(cbRes.body)).not.toContain("fixture-gh-token");
    expect(cbRes.body.repositories).toHaveLength(1);

    const repoId = cbRes.body.repositories[0].id as string;
    const connectionId = cbRes.body.connection.id as string;

    // Cannot index before selection
    await request(app)
      .post(`/api/v1/repositories/${repoId}/index`)
      .set("Cookie", alice.cookie)
      .send({})
      .expect(400);

    // Select repository
    const selRes = await request(app)
      .post(`/api/v1/repositories/${repoId}/select`)
      .set("Cookie", alice.cookie)
      .send({ selected: true })
      .expect(200);
    expect(selRes.body.repository.selected).toBe(true);

    // Index repository
    const idxRes = await request(app)
      .post(`/api/v1/repositories/${repoId}/index`)
      .set("Cookie", alice.cookie)
      .send({})
      .expect(200);
    expect(idxRes.body.commitSha).toBe(
      "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    );
    expect(idxRes.body.excludedFileCount).toBeGreaterThanOrEqual(1); // .env excluded

    // Retrieve code chunks with path, commitSha, and line numbers
    const chunksRes = await request(app)
      .get(`/api/v1/repositories/${repoId}/chunks`)
      .set("Cookie", alice.cookie)
      .query({ q: "authorizePayment" })
      .expect(200);

    expect(chunksRes.body.chunks).toHaveLength(1);
    expect(chunksRes.body.chunks[0]).toMatchObject({
      path: "src/payment.ts",
      commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
      startLine: 1,
      endLine: 6,
    });

    // Disconnect/revoke connection
    const revRes = await request(app)
      .delete(`/api/v1/connections/${connectionId}`)
      .set("Cookie", alice.cookie)
      .expect(200);
    expect(revRes.body.connection.status).toBe("revoked");
  });

  it("enforces workspace isolation and role permissions on connections and repositories", async () => {
    const identityStore = new InMemoryIdentityStore();
    const repositoryStore = new InMemoryRepositoryStore();
    const app = createApp({ config, logger, identityStore, repositoryStore });

    const alice = await setupUserAndWorkspace(
      app,
      "alice@example.com",
      "Alice WS",
    );
    const bob = await setupUserAndWorkspace(app, "bob@example.com", "Bob WS");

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

    const startRes = await request(app)
      .get("/api/v1/connections/github/start")
      .set("Cookie", alice.cookie)
      .query({ workspaceId: alice.workspaceId })
      .expect(200);

    // Bob cannot hijack Alice's OAuth state
    await request(app)
      .get("/api/v1/connections/github/callback")
      .set("Cookie", bob.cookie)
      .query({ code: "code-1", state: startRes.body.state })
      .expect(403);

    const cbRes = await request(app)
      .get("/api/v1/connections/github/callback")
      .set("Cookie", alice.cookie)
      .query({ code: "code-1", state: startRes.body.state })
      .expect(201);
    const repoId = cbRes.body.repositories[0].id as string;
    const connectionId = cbRes.body.connection.id as string;

    // Viewer cannot connect, select, index, or disconnect
    await request(app)
      .get("/api/v1/connections/github/start")
      .set("Cookie", viewerCookie)
      .query({ workspaceId: alice.workspaceId })
      .expect(403);

    await request(app)
      .post(`/api/v1/repositories/${repoId}/select`)
      .set("Cookie", viewerCookie)
      .send({ selected: true })
      .expect(403);

    await request(app)
      .post(`/api/v1/repositories/${repoId}/index`)
      .set("Cookie", viewerCookie)
      .send({})
      .expect(403);

    await request(app)
      .delete(`/api/v1/connections/${connectionId}`)
      .set("Cookie", viewerCookie)
      .expect(403);

    // Bob (another workspace) cannot select, index, query chunks, or revoke Alice's connection
    await request(app)
      .post(`/api/v1/repositories/${repoId}/select`)
      .set("Cookie", bob.cookie)
      .send({ selected: true })
      .expect(403);

    await request(app)
      .get(`/api/v1/repositories/${repoId}/chunks`)
      .set("Cookie", bob.cookie)
      .expect(403);

    await request(app)
      .delete(`/api/v1/connections/${connectionId}`)
      .set("Cookie", bob.cookie)
      .expect(403);
  });

  it("imports and indexes a local repository directory statically", async () => {
    const identityStore = new InMemoryIdentityStore();
    const repositoryStore = new InMemoryRepositoryStore();
    const app = createApp({ config, logger, identityStore, repositoryStore });

    const alice = await setupUserAndWorkspace(
      app,
      "alice-local@example.com",
      "Local WS",
    );

    const targetDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../packages/config",
    );
    const importRes = await request(app)
      .post("/api/v1/repositories/import-local")
      .set("Cookie", alice.cookie)
      .send({
        workspaceId: alice.workspaceId,
        localPath: targetDir,
      })
      .expect(201);

    expect(importRes.body.repository.fullName).toBe("local/config");
    expect(importRes.body.repository.indexingStatus).toBe("indexed");
    expect(importRes.body.chunkCount).toBeGreaterThanOrEqual(1);

    const chunksRes = await request(app)
      .get(`/api/v1/repositories/${importRes.body.repository.id}/chunks`)
      .set("Cookie", alice.cookie)
      .query({ q: "loadConfig" })
      .expect(200);
    expect(chunksRes.body.chunks.length).toBeGreaterThanOrEqual(1);
  });
});
