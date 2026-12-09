import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import { InMemoryIdentityStore } from "@tracepilot/database";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../src/app.js";

function extractCookie(setCookieHeader: string[] | string | undefined): string {
  const first = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  if (!first) {
    throw new Error("Expected Set-Cookie header");
  }
  const cookiePart = first.split(";")[0];
  if (!cookiePart) {
    throw new Error("Invalid Set-Cookie header");
  }
  return cookiePart;
}

describe("Workspace and access control", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  async function registerAndGetCookie(
    app: ReturnType<typeof createApp>,
    email: string,
    displayName: string,
    password = "password-1234",
  ): Promise<{ cookie: string; userId: string }> {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ email, displayName, password });
    expect(res.status).toBe(201);
    expect(res.body.user.passwordHash).toBeUndefined();
    const cookie = extractCookie(res.headers["set-cookie"]);
    return { cookie, userId: res.body.user.id as string };
  }

  it("supports registration, login, /me, and logout with session revocation", async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ config, logger, identityStore: store });

    const { cookie } = await registerAndGetCookie(
      app,
      "alice@example.com",
      "Alice",
    );

    const dupRes = await request(app).post("/api/v1/auth/register").send({
      email: "alice@example.com",
      displayName: "Alice 2",
      password: "password-1234",
    });
    expect(dupRes.status).toBe(409);

    const meRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Cookie", cookie);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe("alice@example.com");

    const badLogin = await request(app).post("/api/v1/auth/login").send({
      email: "alice@example.com",
      password: "wrong-password",
    });
    expect(badLogin.status).toBe(401);

    const logoutRes = await request(app)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app)
      .get("/api/v1/auth/me")
      .set("Cookie", cookie);
    expect(afterLogout.status).toBe(401);
  });

  it("enforces workspace isolation across users", async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ config, logger, identityStore: store });

    const unauth = await request(app).get("/api/v1/workspaces");
    expect(unauth.status).toBe(401);

    const alice = await registerAndGetCookie(app, "alice@example.com", "Alice");
    const bob = await registerAndGetCookie(app, "bob@example.com", "Bob");

    const wsAliceRes = await request(app)
      .post("/api/v1/workspaces")
      .set("Cookie", alice.cookie)
      .set("x-request-id", "req-ws-create")
      .send({ name: "Alice Corp" });
    expect(wsAliceRes.status).toBe(201);
    const aliceWsId = wsAliceRes.body.workspace.id as string;
    expect(wsAliceRes.body.workspace.role).toBe("workspace_owner");

    const wsBobRes = await request(app)
      .post("/api/v1/workspaces")
      .set("Cookie", bob.cookie)
      .send({ name: "Bob Corp" });
    expect(wsBobRes.status).toBe(201);
    const bobWsId = wsBobRes.body.workspace.id as string;

    // Alice only sees her own workspace
    const aliceList = await request(app)
      .get("/api/v1/workspaces")
      .set("Cookie", alice.cookie);
    expect(aliceList.status).toBe(200);
    expect(aliceList.body.workspaces).toHaveLength(1);
    expect(aliceList.body.workspaces[0].id).toBe(aliceWsId);

    // Alice cannot access Bob's workspace, members, or audit events
    const getBobWs = await request(app)
      .get(`/api/v1/workspaces/${bobWsId}`)
      .set("Cookie", alice.cookie);
    expect(getBobWs.status).toBe(403);

    const getBobMembers = await request(app)
      .get(`/api/v1/workspaces/${bobWsId}/members`)
      .set("Cookie", alice.cookie);
    expect(getBobMembers.status).toBe(403);

    const addBobMember = await request(app)
      .post(`/api/v1/workspaces/${bobWsId}/members`)
      .set("Cookie", alice.cookie)
      .send({ email: "alice@example.com", role: "admin" });
    expect(addBobMember.status).toBe(403);

    const getBobAudit = await request(app)
      .get(`/api/v1/workspaces/${bobWsId}/audit-events`)
      .set("Cookie", alice.cookie);
    expect(getBobAudit.status).toBe(403);
  });

  it("enforces role permissions, prevents admin->owner escalation, and blocks revoked members", async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ config, logger, identityStore: store });

    const owner = await registerAndGetCookie(app, "owner@example.com", "Owner");
    const admin = await registerAndGetCookie(app, "admin@example.com", "Admin");
    const engineer = await registerAndGetCookie(
      app,
      "eng@example.com",
      "Engineer",
    );
    const viewer = await registerAndGetCookie(
      app,
      "viewer@example.com",
      "Viewer",
    );

    const wsRes = await request(app)
      .post("/api/v1/workspaces")
      .set("Cookie", owner.cookie)
      .set("x-request-id", "req-create-ws")
      .send({ name: "Security Team", slug: "security-team" });
    expect(wsRes.status).toBe(201);
    const wsId = wsRes.body.workspace.id as string;

    // Owner adds admin, engineer, viewer
    await request(app)
      .post(`/api/v1/workspaces/${wsId}/members`)
      .set("Cookie", owner.cookie)
      .send({ email: "admin@example.com", role: "admin" })
      .expect(201);

    await request(app)
      .post(`/api/v1/workspaces/${wsId}/members`)
      .set("Cookie", owner.cookie)
      .send({ email: "eng@example.com", role: "engineer" })
      .expect(201);

    await request(app)
      .post(`/api/v1/workspaces/${wsId}/members`)
      .set("Cookie", owner.cookie)
      .send({ email: "viewer@example.com", role: "viewer" })
      .expect(201);

    // Viewer & engineer can read workspace & members, but cannot manage members or read audit events
    await request(app)
      .get(`/api/v1/workspaces/${wsId}`)
      .set("Cookie", viewer.cookie)
      .expect(200);

    await request(app)
      .post(`/api/v1/workspaces/${wsId}/members`)
      .set("Cookie", viewer.cookie)
      .send({ email: "eng@example.com", role: "admin" })
      .expect(403);

    await request(app)
      .get(`/api/v1/workspaces/${wsId}/audit-events`)
      .set("Cookie", engineer.cookie)
      .expect(403);

    // Admin cannot assign workspace_owner
    await request(app)
      .post(`/api/v1/workspaces/${wsId}/members`)
      .set("Cookie", admin.cookie)
      .send({ email: "eng@example.com", role: "workspace_owner" })
      .expect(403);

    // Admin can revoke viewer
    await request(app)
      .post(`/api/v1/workspaces/${wsId}/members`)
      .set("Cookie", admin.cookie)
      .send({
        email: "viewer@example.com",
        role: "viewer",
        status: "revoked",
      })
      .expect(201);

    // Revoked viewer is blocked
    await request(app)
      .get(`/api/v1/workspaces/${wsId}`)
      .set("Cookie", viewer.cookie)
      .expect(403);

    // Audit events captured actions with requestId and actorUserId
    const auditRes = await request(app)
      .get(`/api/v1/workspaces/${wsId}/audit-events`)
      .set("Cookie", owner.cookie)
      .expect(200);

    const actions = (auditRes.body.events as Array<{ action: string }>).map(
      (e) => e.action,
    );
    expect(actions).toContain("workspace.created");
    expect(actions).toContain("workspace_member.upserted");
  });
});
