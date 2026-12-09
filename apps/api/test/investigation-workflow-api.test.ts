import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@tracepilot/config";
import {
  InMemoryIdentityStore,
  InMemoryIncidentStore,
  InMemoryLogStore,
  InMemoryRepositoryStore,
  InMemoryWorkflowStore,
} from "@tracepilot/database";
import type { LlmProviderAdapter } from "@tracepilot/llm";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "../src/app.js";

function extractCookie(setCookieHeader: string[] | string | undefined): string {
  const first = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  return (first ?? "").split(";")[0] ?? "";
}

describe("Investigation workflow API", () => {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  const logger = createLogger({ service: "api-test", level: "silent" });

  async function seedIncident(app: ReturnType<typeof createApp>) {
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

    const startRes = await request(app)
      .get("/api/v1/connections/github/start")
      .set("Cookie", aliceCookie)
      .query({ workspaceId: aliceWsId });
    const cbRes = await request(app)
      .get("/api/v1/connections/github/callback")
      .set("Cookie", aliceCookie)
      .query({ code: "code-1", state: startRes.body.state });
    const repoId = cbRes.body.repositories[0].id as string;

    await request(app)
      .post(`/api/v1/repositories/${repoId}/select`)
      .set("Cookie", aliceCookie)
      .send({ selected: true });
    await request(app)
      .post(`/api/v1/repositories/${repoId}/index`)
      .set("Cookie", aliceCookie)
      .send({});

    const srcRes = await request(app)
      .post("/api/v1/log-sources")
      .set("Cookie", aliceCookie)
      .send({ workspaceId: aliceWsId, name: "Checkout Logs" });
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
      });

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
      });

    return {
      aliceCookie,
      bobCookie,
      incidentId: incRes.body.incident.id as string,
    };
  }

  it("runs investigation workflow, persists steps and evidence-backed report, and enforces workspace isolation", async () => {
    const identityStore = new InMemoryIdentityStore();
    const logStore = new InMemoryLogStore();
    const repositoryStore = new InMemoryRepositoryStore();
    const incidentStore = new InMemoryIncidentStore();
    const workflowStore = new InMemoryWorkflowStore();
    const app = createApp({
      config,
      logger,
      identityStore,
      logStore,
      repositoryStore,
      incidentStore,
      workflowStore,
    });

    const { aliceCookie, bobCookie, incidentId } = await seedIncident(app);

    const invRes = await request(app)
      .post(`/api/v1/incidents/${incidentId}/investigations`)
      .set("Cookie", aliceCookie)
      .send({})
      .expect(201);

    const runId = invRes.body.run.id as string;
    expect(invRes.body.run.state).toBe("report_ready");
    expect(invRes.body.steps.map((s: { stepKey: string }) => s.stepKey)).toEqual([
      "log_analysis",
      "code_navigation",
      "hypothesis_builder",
      "test_planner",
    ]);

    const reportRes = await request(app)
      .get(`/api/v1/workflow-runs/${runId}/report`)
      .set("Cookie", aliceCookie)
      .expect(200);

    const report = reportRes.body.report;
    const validEvidenceIds = new Set(
      (report.evidenceItems as Array<{ id: string }>).map((e) => e.id),
    );
    expect(validEvidenceIds.size).toBeGreaterThanOrEqual(2);
    expect(report.observedFacts.length).toBeGreaterThanOrEqual(1);
    for (const fact of report.observedFacts as Array<{
      evidenceIds: string[];
    }>) {
      for (const id of fact.evidenceIds) {
        expect(validEvidenceIds.has(id)).toBe(true);
      }
    }
    expect(report.hypotheses.length).toBeGreaterThanOrEqual(2);
    expect(report.unknowns.length).toBeGreaterThanOrEqual(1);

    // Bob (another workspace) cannot view run, steps, report, or cancel
    await request(app)
      .get(`/api/v1/workflow-runs/${runId}`)
      .set("Cookie", bobCookie)
      .expect(403);
    await request(app)
      .get(`/api/v1/workflow-runs/${runId}/steps`)
      .set("Cookie", bobCookie)
      .expect(403);
    await request(app)
      .get(`/api/v1/workflow-runs/${runId}/report`)
      .set("Cookie", bobCookie)
      .expect(403);
    await request(app)
      .post(`/api/v1/workflow-runs/${runId}/cancel`)
      .set("Cookie", bobCookie)
      .expect(403);

    // Alice can cancel from report_ready
    const cancelRes = await request(app)
      .post(`/api/v1/workflow-runs/${runId}/cancel`)
      .set("Cookie", aliceCookie)
      .expect(200);
    expect(cancelRes.body.run.state).toBe("cancelled");

    // Cannot retry a cancelled run (invalid transition)
    await request(app)
      .post(`/api/v1/workflow-runs/${runId}/retry`)
      .set("Cookie", aliceCookie)
      .expect(409);
  });

  it("marks run as failed if LLM fabricates evidence IDs and allows bounded retry", async () => {
    let calls = 0;
    const flakyAdapter: LlmProviderAdapter = {
      async synthesizeReport(input) {
        calls += 1;
        if (calls === 1) {
          return {
            model: "test-model",
            tokenUsage: { inputTokens: 10, outputTokens: 10 },
            output: {
              summary: "Bad output",
              observedFacts: [
                {
                  claimType: "observed_fact",
                  statement: "Hallucinated evidence",
                  evidenceIds: ["ev-fabricated-999"],
                },
              ],
              hypotheses: [
                {
                  claimType: "hypothesis",
                  title: "H1",
                  description: "Desc",
                  isLeading: true,
                  supportingEvidenceIds: [],
                  contradictingEvidenceIds: [],
                  confidenceRationale: "Low",
                },
              ],
              recommendations: [],
              unknowns: [],
            },
          };
        }
        const firstId = input.evidenceBundle.items[0]?.id ?? "ev-none";
        return {
          model: "test-model",
          tokenUsage: { inputTokens: 10, outputTokens: 10 },
          output: {
            summary: "Recovered output",
            observedFacts: [
              {
                claimType: "observed_fact",
                statement: "Grounded claim",
                evidenceIds: [firstId],
              },
            ],
            hypotheses: [
              {
                claimType: "hypothesis",
                title: "H1",
                description: "Desc",
                isLeading: true,
                supportingEvidenceIds: [firstId],
                contradictingEvidenceIds: [],
                confidenceRationale: "Grounded",
              },
            ],
            recommendations: [],
            unknowns: [],
          },
        };
      },
    };

    const app = createApp({ config, logger, llmAdapter: flakyAdapter });
    const { aliceCookie, incidentId } = await seedIncident(app);

    const failRes = await request(app)
      .post(`/api/v1/incidents/${incidentId}/investigations`)
      .set("Cookie", aliceCookie)
      .send({})
      .expect(201);

    expect(failRes.body.run.state).toBe("failed");
    expect(failRes.body.run.errorCode).toBe("FABRICATED_EVIDENCE_REJECTED");
    expect(failRes.body.report).toBeNull();

    const retryRes = await request(app)
      .post(`/api/v1/workflow-runs/${failRes.body.run.id}/retry`)
      .set("Cookie", aliceCookie)
      .send({})
      .expect(200);

    expect(retryRes.body.run.state).toBe("report_ready");
    expect(retryRes.body.report).not.toBeNull();
  });
});
