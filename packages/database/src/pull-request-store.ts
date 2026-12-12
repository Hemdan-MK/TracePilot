import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PullRequestRecord, PullRequestStatus } from "@tracepilot/contracts";
import type { DatabasePool } from "./index.js";

export interface IssuedApprovalToken {
  rawToken: string;
  patchProposalId: string;
  expiresAt: string;
}

export interface PullRequestStore {
  issueApprovalToken(input: {
    workspaceId: string;
    patchProposalId: string;
    issuedToUserId: string;
    ttlSeconds?: number;
  }): Promise<IssuedApprovalToken>;
  verifyAndConsumeApprovalToken(input: {
    workspaceId: string;
    patchProposalId: string;
    userId: string;
    rawToken: string;
  }): Promise<{ valid: boolean; reason?: string }>;

  createPullRequest(input: {
    patchProposalId: string;
    workspaceId: string;
    providerPrId: string;
    branchName: string;
    url: string;
    status: PullRequestStatus;
    createdBy: string;
  }): Promise<PullRequestRecord>;
  findPullRequestByPatchId(
    patchProposalId: string,
  ): Promise<PullRequestRecord | null>;
}

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export class PostgresPullRequestStore implements PullRequestStore {
  constructor(private readonly pool: DatabasePool) {}

  async issueApprovalToken(input: {
    workspaceId: string;
    patchProposalId: string;
    issuedToUserId: string;
    ttlSeconds?: number;
  }): Promise<IssuedApprovalToken> {
    const id = randomUUID();
    const rawToken = `tp_apr_${randomBytes(24).toString("base64url")}`;
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(
      Date.now() + (input.ttlSeconds ?? 600) * 1000,
    );

    await this.pool.query(
      `INSERT INTO approval_tokens
         (id, workspace_id, patch_proposal_id, issued_to_user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        input.workspaceId,
        input.patchProposalId,
        input.issuedToUserId,
        tokenHash,
        expiresAt,
      ],
    );

    return {
      rawToken,
      patchProposalId: input.patchProposalId,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async verifyAndConsumeApprovalToken(input: {
    workspaceId: string;
    patchProposalId: string;
    userId: string;
    rawToken: string;
  }): Promise<{ valid: boolean; reason?: string }> {
    const tokenHash = hashToken(input.rawToken);
    const res = await this.pool.query<{ id: string }>(
      `UPDATE approval_tokens
       SET consumed_at = NOW()
       WHERE token_hash = $1
         AND workspace_id = $2
         AND patch_proposal_id = $3
         AND issued_to_user_id = $4
         AND consumed_at IS NULL
         AND expires_at > NOW()
       RETURNING id`,
      [tokenHash, input.workspaceId, input.patchProposalId, input.userId],
    );

    if (res.rows.length === 0) {
      return {
        valid: false,
        reason: "Approval token is invalid, expired, or already used",
      };
    }
    return { valid: true };
  }

  async createPullRequest(input: {
    patchProposalId: string;
    workspaceId: string;
    providerPrId: string;
    branchName: string;
    url: string;
    status: PullRequestStatus;
    createdBy: string;
  }): Promise<PullRequestRecord> {
    const id = randomUUID();
    const res = await this.pool.query<{
      id: string;
      patch_proposal_id: string;
      workspace_id: string;
      provider_pr_id: string;
      branch_name: string;
      url: string;
      status: PullRequestStatus;
      created_by: string;
      created_at: Date;
    }>(
      `INSERT INTO pull_requests
         (id, patch_proposal_id, workspace_id, provider_pr_id, branch_name, url, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, patch_proposal_id, workspace_id, provider_pr_id, branch_name, url, status, created_by, created_at`,
      [
        id,
        input.patchProposalId,
        input.workspaceId,
        input.providerPrId,
        input.branchName,
        input.url,
        input.status,
        input.createdBy,
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to create pull request record");
    return {
      id: row.id,
      patchProposalId: row.patch_proposal_id,
      workspaceId: row.workspace_id,
      providerPrId: row.provider_pr_id,
      branchName: row.branch_name,
      url: row.url,
      status: row.status,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    };
  }

  async findPullRequestByPatchId(
    patchProposalId: string,
  ): Promise<PullRequestRecord | null> {
    const res = await this.pool.query<{
      id: string;
      patch_proposal_id: string;
      workspace_id: string;
      provider_pr_id: string;
      branch_name: string;
      url: string;
      status: PullRequestStatus;
      created_by: string;
      created_at: Date;
    }>(
      `SELECT id, patch_proposal_id, workspace_id, provider_pr_id, branch_name, url, status, created_by, created_at
       FROM pull_requests WHERE patch_proposal_id = $1`,
      [patchProposalId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      patchProposalId: row.patch_proposal_id,
      workspaceId: row.workspace_id,
      providerPrId: row.provider_pr_id,
      branchName: row.branch_name,
      url: row.url,
      status: row.status,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    };
  }
}

export class InMemoryPullRequestStore implements PullRequestStore {
  private readonly tokens = new Map<
    string,
    {
      workspaceId: string;
      patchProposalId: string;
      issuedToUserId: string;
      expiresAtMs: number;
      consumed: boolean;
    }
  >();
  private readonly prs = new Map<string, PullRequestRecord>();

  async issueApprovalToken(input: {
    workspaceId: string;
    patchProposalId: string;
    issuedToUserId: string;
    ttlSeconds?: number;
  }): Promise<IssuedApprovalToken> {
    const rawToken = `tp_apr_${randomBytes(24).toString("base64url")}`;
    const tokenHash = hashToken(rawToken);
    const expiresAtMs = Date.now() + (input.ttlSeconds ?? 600) * 1000;
    this.tokens.set(tokenHash, {
      workspaceId: input.workspaceId,
      patchProposalId: input.patchProposalId,
      issuedToUserId: input.issuedToUserId,
      expiresAtMs,
      consumed: false,
    });
    return {
      rawToken,
      patchProposalId: input.patchProposalId,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async verifyAndConsumeApprovalToken(input: {
    workspaceId: string;
    patchProposalId: string;
    userId: string;
    rawToken: string;
  }): Promise<{ valid: boolean; reason?: string }> {
    const tokenHash = hashToken(input.rawToken);
    const record = this.tokens.get(tokenHash);
    if (
      !record ||
      record.consumed ||
      record.expiresAtMs <= Date.now() ||
      record.workspaceId !== input.workspaceId ||
      record.patchProposalId !== input.patchProposalId ||
      record.issuedToUserId !== input.userId
    ) {
      return {
        valid: false,
        reason: "Approval token is invalid, expired, or already used",
      };
    }
    record.consumed = true;
    return { valid: true };
  }

  async createPullRequest(input: {
    patchProposalId: string;
    workspaceId: string;
    providerPrId: string;
    branchName: string;
    url: string;
    status: PullRequestStatus;
    createdBy: string;
  }): Promise<PullRequestRecord> {
    const pr: PullRequestRecord = {
      id: randomUUID(),
      patchProposalId: input.patchProposalId,
      workspaceId: input.workspaceId,
      providerPrId: input.providerPrId,
      branchName: input.branchName,
      url: input.url,
      status: input.status,
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
    };
    this.prs.set(input.patchProposalId, pr);
    return pr;
  }

  async findPullRequestByPatchId(
    patchProposalId: string,
  ): Promise<PullRequestRecord | null> {
    return this.prs.get(patchProposalId) ?? null;
  }
}
