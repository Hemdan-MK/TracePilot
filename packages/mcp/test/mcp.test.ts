import { describe, expect, it } from "vitest";
import {
  InMemoryIdentityStore,
  InMemoryLogStore,
  InMemoryRepositoryStore,
} from "@tracepilot/database";
import {
  encryptSecret,
  FixtureGitHubProviderClient,
} from "@tracepilot/github";
import { indexRepositorySnapshot } from "@tracepilot/repository-index";
import { ToolGateway, TracePilotMcpServer } from "../src/index.js";

describe("mcp tool gateway and server", () => {
  const encryptionSecret = "test-secret-for-mcp-gateway-32ch";

  async function setupContext() {
    const identityStore = new InMemoryIdentityStore();
    const repositoryStore = new InMemoryRepositoryStore();
    const logStore = new InMemoryLogStore();
    const githubClient = new FixtureGitHubProviderClient();

    const alice = await identityStore.createUser({
      email: "alice@example.com",
      displayName: "Alice",
      passwordHash: "hash",
    });
    const bob = await identityStore.createUser({
      email: "bob@example.com",
      displayName: "Bob",
      passwordHash: "hash",
    });

    const wsA = await identityStore.createWorkspaceWithOwner({
      name: "WS A",
      slug: "ws-a",
      ownerUserId: alice.id,
    });
    const wsB = await identityStore.createWorkspaceWithOwner({
      name: "WS B",
      slug: "ws-b",
      ownerUserId: bob.id,
    });

    const connA = await repositoryStore.createConnection({
      workspaceId: wsA.id,
      provider: "github",
      encryptedCredentialReference: encryptSecret("tok-a", encryptionSecret),
      installationId: "inst-1",
      grantedScopes: ["repo:read"],
      createdBy: alice.id,
    });
    const repoA = await repositoryStore.upsertRepository({
      workspaceId: wsA.id,
      providerConnectionId: connA.id,
      providerRepositoryId: "1001",
      fullName: "acme/checkout-service",
      defaultBranch: "main",
    });
    await repositoryStore.setRepositorySelected(repoA.id, true);

    const snapshot = await githubClient.fetchRepositorySnapshotAtCommit(
      "tok-a",
      repoA.fullName,
      "main",
    );
    const indexed = indexRepositorySnapshot({
      commitSha: snapshot.commitSha,
      files: snapshot.files,
    });
    await repositoryStore.replaceRepositoryIndex({
      workspaceId: wsA.id,
      repositoryId: repoA.id,
      commitSha: snapshot.commitSha,
      files: indexed.files,
      chunks: indexed.chunks,
    });

    const gateway = new ToolGateway({
      identityStore,
      repositoryStore,
      logStore,
      githubClient,
      encryptionSecret,
      maxOutputBytes: 4096,
      approvalVerifier: async ({ approvalToken }) => ({
        valid: approvalToken === "valid-human-approval-token",
      }),
      githubWriteExecutor: {
        async createBranch({ branchName, baseCommitSha }) {
          return { branchName, sha: baseCommitSha };
        },
        async createDraftPullRequest({ headBranch, title }) {
          return {
            prNumber: 42,
            url: `https://github.com/acme/checkout-service/pull/42?head=${headBranch}&title=${encodeURIComponent(title)}`,
            draft: true,
          };
        },
      },
    });

    const server = new TracePilotMcpServer(gateway);
    return { identityStore, alice, bob, wsA, wsB, repoA, server, gateway };
  }

  it("exposes only allowlisted tools per state and enforces workspace isolation", async () => {
    const { alice, bob, wsA, repoA, server, identityStore } =
      await setupContext();

    const listInvestigating = await server.handleJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      {
        workspaceId: wsA.id,
        actorUserId: alice.id,
        workflowState: "investigating",
        requestId: "req-1",
      },
    );
    const tools = (
      listInvestigating.result as { tools: Array<{ name: string }> }
    ).tools.map((t) => t.name);
    expect(tools).toContain("github.search_code");
    expect(tools).not.toContain("github.create_draft_pull_request");

    // Authorized read succeeds
    const searchRes = await server.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "github.search_code",
          arguments: { repositoryId: repoA.id, q: "authorizePayment" },
        },
      },
      {
        workspaceId: wsA.id,
        actorUserId: alice.id,
        workflowState: "investigating",
        requestId: "req-2",
      },
    );
    expect((searchRes.result as { ok: boolean }).ok).toBe(true);

    // Cross-workspace Bob is blocked
    const bobRes = await server.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "github.search_code",
          arguments: { repositoryId: repoA.id, q: "authorizePayment" },
        },
      },
      {
        workspaceId: wsA.id,
        actorUserId: bob.id,
        workflowState: "investigating",
        requestId: "req-3",
      },
    );
    expect((bobRes.result as { error: { code: string } }).error.code).toBe(
      "FORBIDDEN",
    );

    // Disallowed in state
    const badStateRes = await server.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "github.create_branch",
          arguments: {
            repositoryId: repoA.id,
            branchName: "fix/payment",
            baseCommitSha: "a1b2c3d4e5f6",
          },
        },
      },
      {
        workspaceId: wsA.id,
        actorUserId: alice.id,
        workflowState: "investigating",
        requestId: "req-4",
      },
    );
    expect(
      (badStateRes.result as { error: { code: string } }).error.code,
    ).toBe("TOOL_NOT_ALLOWED_IN_STATE");

    const audits = await identityStore.listAuditEvents(wsA.id);
    expect(audits.some((a) => a.action === "mcp.tool_allowed")).toBe(true);
    expect(audits.some((a) => a.action === "mcp.tool_denied")).toBe(true);
  });

  it("requires valid human approval token for write tools and redacts secrets in file reads", async () => {
    const { alice, wsA, repoA, server } = await setupContext();

    // Missing approval token -> APPROVAL_REQUIRED
    const noTokenRes = await server.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "github.create_branch",
          arguments: {
            repositoryId: repoA.id,
            branchName: "fix/payment",
            baseCommitSha: "a1b2c3d4e5f6",
          },
        },
      },
      {
        workspaceId: wsA.id,
        actorUserId: alice.id,
        workflowState: "awaiting_pr_approval",
        requestId: "req-5",
      },
    );
    expect((noTokenRes.result as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    // Valid approval token -> allowed
    const withTokenRes = await server.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "github.create_branch",
          arguments: {
            repositoryId: repoA.id,
            branchName: "fix/payment",
            baseCommitSha: "a1b2c3d4e5f6",
          },
        },
      },
      {
        workspaceId: wsA.id,
        actorUserId: alice.id,
        workflowState: "awaiting_pr_approval",
        requestId: "req-6",
        approvalToken: "valid-human-approval-token",
      },
    );
    expect((withTokenRes.result as { ok: boolean }).ok).toBe(true);

    // Reading .env redacts secret
    const envRead = await server.handleJsonRpc(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "github.get_file_at_commit",
          arguments: {
            repositoryId: repoA.id,
            commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
            path: ".env",
          },
        },
      },
      {
        workspaceId: wsA.id,
        actorUserId: alice.id,
        workflowState: "investigating",
        requestId: "req-7",
      },
    );
    const data = (envRead.result as { data: { content: string } }).data;
    expect(data.content).not.toContain("sk-live-do-not-index-123456");
  });
});
