import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../src/app.js";

function extractCookie(setCookieHeader: string[] | string | undefined): string {
  const first = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  return (first ?? "").split(";")[0] ?? "";
}

describe("Draft PR approval workflow API", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  async function seedApprovedPatch(app: ReturnType<typeof createApp>) {
    const reg = await request(app).post("/api/v1/auth/register").send({
      email: "alice@example.com",
      displayName: "Alice",
      password: "password-1234",
    });
    const cookie = extractCookie(reg.headers["set-cookie"]);
    const ws = await request(app)
      .post("/api/v1/workspaces")
      .set("Cookie", cookie)
      .send({ name: "Alice WS" });
    const workspaceId = ws.body.workspace.id as string;

    const startRes = await request(app)
      .get("/api/v1/connections/github/start")
      .set("Cookie", cookie)
      .query({ workspaceId });
    const cbRes = await request(app)
      .get("/api/v1/connections/github/callback")
      .set("Cookie", cookie)
      .query({ code: "code-1", state: startRes.body.state });
    const repoId = cbRes.body.repositories[0].id as string;

    await request(app)
      .post(`/api/v1/repositories/${repoId}/select`)
      .set("Cookie", cookie)
      .send({ selected: true });
    await request(app)
      .post(`/api/v1/repositories/${repoId}/index`)
      .set("Cookie", cookie)
      .send({});

    const srcRes = await request(app)
      .post("/api/v1/log-sources")
      .set("Cookie", cookie)
      .send({ workspaceId, name: "Checkout Logs" });
    const logSourceId = srcRes.body.logSource.id as string;

    await request(app)
      .post(`/api/v1/log-sources/${logSourceId}/uploads`)
      .set("Cookie", cookie)
      .send({
        sourceFile: "checkout.jsonl",
        content: JSON.stringify({
          timestamp: "2026-12-01T10:01:00.000Z",
          level: "error",
          service: "checkout",
          message: "authorizePayment threw Amount must be positive",
        }),
      });

    const incRes = await request(app)
      .post("/api/v1/incidents")
      .set("Cookie", cookie)
      .send({
        workspaceId,
        title: "Payment error",
        description: "Why did authorizePayment fail?",
        repositoryId: repoId,
        logSourceId,
        timeFrom: "2026-12-01T09:55:00.000Z",
        timeTo: "2026-12-01T10:10:00.000Z",
      });

    const invRes = await request(app)
      .post(`/api/v1/incidents/${incRes.body.incident.id}/investigations`)
      .set("Cookie", cookie)
      .send({});
    const runId = invRes.body.run.id as string;

    const patchRes = await request(app)
      .post(`/api/v1/workflow-runs/${runId}/patch-proposals`)
      .set("Cookie", cookie)
      .send({});
    const patchId = patchRes.body.patch.id as string;

    return { cookie, workspaceId, runId, patchId };
  }

  it("blocks draft PR creation without explicit approval and single-use approval token", async () => {
    const app = createApp({ config, logger });
    const { cookie, runId, patchId } = await seedApprovedPatch(app);

    // Unapproved patch cannot get a PR approval token or create draft PR
    await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/pr-approval-token`)
      .set("Cookie", cookie)
      .send({})
      .expect(403);

    await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/create-draft-pr`)
      .set("Cookie", cookie)
      .send({ approvalToken: "forged-token" })
      .expect(403);

    // Approve patch
    await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/approve`)
      .set("Cookie", cookie)
      .send({})
      .expect(200);

    // Forged token still rejected even after patch approval
    await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/create-draft-pr`)
      .set("Cookie", cookie)
      .send({ approvalToken: "forged-token" })
      .expect(403);

    // Issue real human approval token
    const tokenRes = await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/pr-approval-token`)
      .set("Cookie", cookie)
      .send({})
      .expect(201);
    const approvalToken = tokenRes.body.approvalToken as string;

    // Create draft PR succeeds
    const prRes = await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/create-draft-pr`)
      .set("Cookie", cookie)
      .send({ approvalToken })
      .expect(201);

    expect(prRes.body.pullRequest.status).toBe("draft");
    expect(prRes.body.pullRequest.url).toContain("github.com");

    // Workflow run is now pr_created
    const runRes = await request(app)
      .get(`/api/v1/workflow-runs/${runId}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(runRes.body.run.state).toBe("pr_created");

    // Reusing the same single-use token is rejected (409 PR_ALREADY_EXISTS or 403)
    const reuseRes = await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/create-draft-pr`)
      .set("Cookie", cookie)
      .send({ approvalToken });
    expect([403, 409]).toContain(reuseRes.status);
  });
});
