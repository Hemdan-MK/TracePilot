import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import { FixtureGitHubProviderClient } from "@tracepilot/github";
import { createLogger } from "@tracepilot/observability";
import type { SandboxRunner } from "@tracepilot/sandbox-runner";
import { createApp } from "../src/app.js";

function extractCookie(setCookieHeader: string[] | string | undefined): string {
  const first = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  return (first ?? "").split(";")[0] ?? "";
}

describe("Patch proposal and sandbox execution API", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  async function seedReportReadyRun(
    app: ReturnType<typeof createApp>,
    email = "alice@example.com",
  ) {
    const reg = await request(app).post("/api/v1/auth/register").send({
      email,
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

    return { cookie, runId: invRes.body.run.id as string };
  }

  it("requires approval before sandbox test runs and leaves execution disabled by default", async () => {
    const app = createApp({ config, logger });
    const { cookie, runId } = await seedReportReadyRun(app);

    const patchRes = await request(app)
      .post(`/api/v1/workflow-runs/${runId}/patch-proposals`)
      .set("Cookie", cookie)
      .send({})
      .expect(201);

    const patchId = patchRes.body.patch.id as string;
    expect(patchRes.body.patch.diffContent).toContain("src/payment.ts");
    expect(patchRes.body.run.state).toBe("awaiting_approval");

    // Cannot run tests before explicit human approval
    await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/test-runs`)
      .set("Cookie", cookie)
      .send({})
      .expect(403);

    // Approve patch
    const approveRes = await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/approve`)
      .set("Cookie", cookie)
      .send({})
      .expect(200);
    expect(approveRes.body.patch.status).toBe("approved");

    // Default sandbox runner is disabled -> 503 SANDBOX_DISABLED
    const testRunRes = await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/test-runs`)
      .set("Cookie", cookie)
      .send({})
      .expect(503);
    expect(testRunRes.body.execution.status).toBe("disabled");
  });

  it("runs approved patch tests in an isolated sandbox runner and transitions to tests_completed", async () => {
    const mockSandboxRunner: SandboxRunner = {
      async execute() {
        return {
          environmentImage: "tracepilot-sandbox:node22",
          status: "passed",
          exitCode: 0,
          resourceUsage: { durationMs: 120, isolated: true },
          stdoutRedacted: "1 test passed",
          stderrRedacted: "",
          completedAt: new Date().toISOString(),
        };
      },
    };

    const app = createApp({
      config,
      logger,
      sandboxRunner: mockSandboxRunner,
    });
    const { cookie, runId } = await seedReportReadyRun(app);

    const patchRes = await request(app)
      .post(`/api/v1/workflow-runs/${runId}/patch-proposals`)
      .set("Cookie", cookie)
      .send({})
      .expect(201);
    const patchId = patchRes.body.patch.id as string;

    await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/approve`)
      .set("Cookie", cookie)
      .send({})
      .expect(200);

    const execRes = await request(app)
      .post(`/api/v1/patch-proposals/${patchId}/test-runs`)
      .set("Cookie", cookie)
      .send({ testCommand: "npm test" })
      .expect(201);
    expect(execRes.body.execution.status).toBe("passed");
    expect(execRes.body.execution.exitCode).toBe(0);

    const runRes = await request(app)
      .get(`/api/v1/workflow-runs/${runId}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(runRes.body.run.state).toBe("tests_completed");
  });

  it("rejects patch generation if repository commit SHA is stale", async () => {
    let fetchCount = 0;
    const baseClient = new FixtureGitHubProviderClient();
    const changingClient: FixtureGitHubProviderClient = {
      ...baseClient,
      buildAuthorizeUrl: baseClient.buildAuthorizeUrl.bind(baseClient),
      exchangeCodeForToken: baseClient.exchangeCodeForToken.bind(baseClient),
      listRepositories: baseClient.listRepositories.bind(baseClient),
      async fetchRepositorySnapshotAtCommit(token, fullName, ref) {
        fetchCount += 1;
        const snap = await baseClient.fetchRepositorySnapshotAtCommit(
          token,
          fullName,
          ref,
        );
        if (fetchCount >= 2) {
          return {
            ...snap,
            commitSha: "ffffffffffffffffffffffffffffffffffffffff",
          };
        }
        return snap;
      },
    } as FixtureGitHubProviderClient;

    const app = createApp({ config, logger, githubClient: changingClient });
    const { cookie, runId } = await seedReportReadyRun(app);

    const patchRes = await request(app)
      .post(`/api/v1/workflow-runs/${runId}/patch-proposals`)
      .set("Cookie", cookie)
      .send({})
      .expect(409);
    expect(patchRes.body.error.code).toBe("STALE_COMMIT_SHA");
  });
});
