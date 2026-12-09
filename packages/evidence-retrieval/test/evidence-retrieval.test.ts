import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  InMemoryIncidentStore,
  InMemoryLogStore,
  InMemoryRepositoryStore,
} from "@tracepilot/database";
import { FixtureGitHubProviderClient } from "@tracepilot/github";
import { parseAndRedactLogs } from "@tracepilot/log-ingestion";
import { indexRepositorySnapshot } from "@tracepilot/repository-index";
import {
  buildEvidenceBundle,
  EvidenceRetrievalAccessError,
} from "../src/index.js";

interface RetrievalEvalCase {
  caseId: string;
  title: string;
  description: string;
  timeFrom: string;
  timeTo: string;
  logs: string[];
  expectedFilePaths: string[];
  expectedLogLines: number[];
}

const EVAL_DATASET_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/retrieval-cases.json",
);

describe("evidence-retrieval", () => {
  it("retrieves expected log, code, and documentation evidence for fixture evaluation cases", async () => {
    const cases = JSON.parse(
      readFileSync(EVAL_DATASET_PATH, "utf8"),
    ) as RetrievalEvalCase[];

    const logStore = new InMemoryLogStore();
    const repoStore = new InMemoryRepositoryStore();
    const incidentStore = new InMemoryIncidentStore();
    const github = new FixtureGitHubProviderClient();

    const workspaceId = "11111111-1111-4111-8111-111111111111";
    const userId = "22222222-2222-4222-8222-222222222222";

    const conn = await repoStore.createConnection({
      workspaceId,
      provider: "github",
      encryptedCredentialReference: "enc:test",
      installationId: "inst-1",
      grantedScopes: ["repo:read"],
      createdBy: userId,
    });

    const repo = await repoStore.upsertRepository({
      workspaceId,
      providerConnectionId: conn.id,
      providerRepositoryId: "1001",
      fullName: "acme/checkout-service",
      defaultBranch: "main",
    });
    await repoStore.setRepositorySelected(repo.id, true);

    const snapshot = await github.fetchRepositorySnapshotAtCommit(
      "token",
      "acme/checkout-service",
      "main",
    );
    const indexed = indexRepositorySnapshot({
      commitSha: snapshot.commitSha,
      files: snapshot.files,
    });
    await repoStore.replaceRepositoryIndex({
      workspaceId,
      repositoryId: repo.id,
      commitSha: snapshot.commitSha,
      files: indexed.files,
      chunks: indexed.chunks,
    });
    await repoStore.updateRepositoryIndexStatus({
      repositoryId: repo.id,
      indexingStatus: "indexed",
      indexedCommitSha: snapshot.commitSha,
    });

    for (const evalCase of cases) {
      const logSource = await logStore.createLogSource({
        workspaceId,
        name: evalCase.caseId,
        sourceType: "synthetic_upload",
      });
      const parsed = parseAndRedactLogs({
        sourceFile: `${evalCase.caseId}.jsonl`,
        content: evalCase.logs.join("\n"),
      });
      await logStore.insertLogEvents({
        workspaceId,
        logSourceId: logSource.id,
        events: parsed.events,
      });

      const incident = await incidentStore.createIncident({
        workspaceId,
        title: evalCase.title,
        description: evalCase.description,
        repositoryId: repo.id,
        logSourceId: logSource.id,
        timeFrom: evalCase.timeFrom,
        timeTo: evalCase.timeTo,
        createdBy: userId,
      });

      const bundle = await buildEvidenceBundle({
        workspaceId,
        incident,
        repositoryStore: repoStore,
        logStore,
      });

      const retrievedCodePaths = new Set(
        bundle.items
          .filter((i) => i.evidenceType !== "log_event")
          .map((i) => i.filePath),
      );
      for (const expectedPath of evalCase.expectedFilePaths) {
        expect(retrievedCodePaths.has(expectedPath)).toBe(true);
      }

      const retrievedLogLines = new Set(
        bundle.items
          .filter((i) => i.evidenceType === "log_event")
          .map((i) => i.startLine),
      );
      for (const expectedLine of evalCase.expectedLogLines) {
        expect(retrievedLogLines.has(expectedLine)).toBe(true);
      }
    }
  });

  it("blocks cross-workspace or unselected repository evidence retrieval", async () => {
    const logStore = new InMemoryLogStore();
    const repoStore = new InMemoryRepositoryStore();
    const incidentStore = new InMemoryIncidentStore();

    const wsA = "11111111-1111-4111-8111-111111111111";
    const wsB = "33333333-3333-4333-8333-333333333333";
    const userId = "22222222-2222-4222-8222-222222222222";

    const conn = await repoStore.createConnection({
      workspaceId: wsA,
      provider: "github",
      encryptedCredentialReference: "enc:test",
      installationId: null,
      grantedScopes: [],
      createdBy: userId,
    });
    const repo = await repoStore.upsertRepository({
      workspaceId: wsA,
      providerConnectionId: conn.id,
      providerRepositoryId: "1001",
      fullName: "acme/checkout-service",
      defaultBranch: "main",
    });
    const logSource = await logStore.createLogSource({
      workspaceId: wsA,
      name: "Logs",
      sourceType: "synthetic_upload",
    });
    const incident = await incidentStore.createIncident({
      workspaceId: wsA,
      title: "Incident",
      description: "Testing isolation",
      repositoryId: repo.id,
      logSourceId: logSource.id,
      timeFrom: "2026-12-01T09:00:00.000Z",
      timeTo: "2026-12-01T10:00:00.000Z",
      createdBy: userId,
    });

    // Cross-workspace rejected
    await expect(
      buildEvidenceBundle({
        workspaceId: wsB,
        incident,
        repositoryStore: repoStore,
        logStore,
      }),
    ).rejects.toBeInstanceOf(EvidenceRetrievalAccessError);

    // Unselected repository rejected even in same workspace
    await expect(
      buildEvidenceBundle({
        workspaceId: wsA,
        incident,
        repositoryStore: repoStore,
        logStore,
      }),
    ).rejects.toBeInstanceOf(EvidenceRetrievalAccessError);
  });
});
