import { randomUUID } from "node:crypto";
import type {
  PatchProposal,
  PatchProposalStatus,
  SandboxExecution,
  SandboxExecutionStatus,
} from "@tracepilot/contracts";
import type { DatabasePool } from "./index.js";

export interface PatchSandboxStore {
  createPatchProposal(input: {
    workflowRunId: string;
    workspaceId: string;
    baseCommitSha: string;
    diffContent: string;
    diffSummary: string;
    targetFiles: string[];
  }): Promise<PatchProposal>;
  findPatchProposalById(patchId: string): Promise<PatchProposal | null>;
  approvePatchProposal(
    patchId: string,
    approvedBy: string,
  ): Promise<PatchProposal | null>;
  rejectPatchProposal(
    patchId: string,
    rejectedBy: string,
  ): Promise<PatchProposal | null>;

  createSandboxExecution(input: {
    patchProposalId: string;
    workspaceId: string;
    environmentImage: string;
    status: SandboxExecutionStatus;
    exitCode: number | null;
    resourceUsage: Record<string, unknown>;
    stdoutRedacted: string;
    stderrRedacted: string;
    completedAt: string | null;
  }): Promise<SandboxExecution>;
  findSandboxExecutionById(
    executionId: string,
  ): Promise<SandboxExecution | null>;
}

export class PostgresPatchSandboxStore implements PatchSandboxStore {
  constructor(private readonly pool: DatabasePool) {}

  async createPatchProposal(input: {
    workflowRunId: string;
    workspaceId: string;
    baseCommitSha: string;
    diffContent: string;
    diffSummary: string;
    targetFiles: string[];
  }): Promise<PatchProposal> {
    const id = randomUUID();
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      workspace_id: string;
      base_commit_sha: string;
      diff_content: string;
      diff_summary: string;
      target_files: string[];
      status: PatchProposalStatus;
      created_at: Date;
      approved_by: string | null;
      approved_at: Date | null;
      rejected_by: string | null;
      rejected_at: Date | null;
    }>(
      `INSERT INTO patch_proposals
         (id, workflow_run_id, workspace_id, base_commit_sha, diff_content, diff_summary, target_files)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING id, workflow_run_id, workspace_id, base_commit_sha, diff_content, diff_summary,
                 target_files, status, created_at, approved_by, approved_at, rejected_by, rejected_at`,
      [
        id,
        input.workflowRunId,
        input.workspaceId,
        input.baseCommitSha,
        input.diffContent,
        input.diffSummary,
        JSON.stringify(input.targetFiles),
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to create patch proposal");
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      workspaceId: row.workspace_id,
      baseCommitSha: row.base_commit_sha,
      diffContent: row.diff_content,
      diffSummary: row.diff_summary,
      targetFiles: row.target_files,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      approvedBy: row.approved_by,
      approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
      rejectedBy: row.rejected_by,
      rejectedAt: row.rejected_at ? row.rejected_at.toISOString() : null,
    };
  }

  async findPatchProposalById(patchId: string): Promise<PatchProposal | null> {
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      workspace_id: string;
      base_commit_sha: string;
      diff_content: string;
      diff_summary: string;
      target_files: string[];
      status: PatchProposalStatus;
      created_at: Date;
      approved_by: string | null;
      approved_at: Date | null;
      rejected_by: string | null;
      rejected_at: Date | null;
    }>(
      `SELECT id, workflow_run_id, workspace_id, base_commit_sha, diff_content, diff_summary,
              target_files, status, created_at, approved_by, approved_at, rejected_by, rejected_at
       FROM patch_proposals WHERE id = $1`,
      [patchId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      workspaceId: row.workspace_id,
      baseCommitSha: row.base_commit_sha,
      diffContent: row.diff_content,
      diffSummary: row.diff_summary,
      targetFiles: row.target_files,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      approvedBy: row.approved_by,
      approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
      rejectedBy: row.rejected_by,
      rejectedAt: row.rejected_at ? row.rejected_at.toISOString() : null,
    };
  }

  async approvePatchProposal(
    patchId: string,
    approvedBy: string,
  ): Promise<PatchProposal | null> {
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      workspace_id: string;
      base_commit_sha: string;
      diff_content: string;
      diff_summary: string;
      target_files: string[];
      status: PatchProposalStatus;
      created_at: Date;
      approved_by: string | null;
      approved_at: Date | null;
      rejected_by: string | null;
      rejected_at: Date | null;
    }>(
      `UPDATE patch_proposals
       SET status = 'approved', approved_by = $2, approved_at = NOW(), rejected_by = NULL, rejected_at = NULL
       WHERE id = $1
       RETURNING id, workflow_run_id, workspace_id, base_commit_sha, diff_content, diff_summary,
                 target_files, status, created_at, approved_by, approved_at, rejected_by, rejected_at`,
      [patchId, approvedBy],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      workspaceId: row.workspace_id,
      baseCommitSha: row.base_commit_sha,
      diffContent: row.diff_content,
      diffSummary: row.diff_summary,
      targetFiles: row.target_files,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      approvedBy: row.approved_by,
      approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
      rejectedBy: row.rejected_by,
      rejectedAt: row.rejected_at ? row.rejected_at.toISOString() : null,
    };
  }

  async rejectPatchProposal(
    patchId: string,
    rejectedBy: string,
  ): Promise<PatchProposal | null> {
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      workspace_id: string;
      base_commit_sha: string;
      diff_content: string;
      diff_summary: string;
      target_files: string[];
      status: PatchProposalStatus;
      created_at: Date;
      approved_by: string | null;
      approved_at: Date | null;
      rejected_by: string | null;
      rejected_at: Date | null;
    }>(
      `UPDATE patch_proposals
       SET status = 'rejected', rejected_by = $2, rejected_at = NOW()
       WHERE id = $1
       RETURNING id, workflow_run_id, workspace_id, base_commit_sha, diff_content, diff_summary,
                 target_files, status, created_at, approved_by, approved_at, rejected_by, rejected_at`,
      [patchId, rejectedBy],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      workspaceId: row.workspace_id,
      baseCommitSha: row.base_commit_sha,
      diffContent: row.diff_content,
      diffSummary: row.diff_summary,
      targetFiles: row.target_files,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      approvedBy: row.approved_by,
      approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
      rejectedBy: row.rejected_by,
      rejectedAt: row.rejected_at ? row.rejected_at.toISOString() : null,
    };
  }

  async createSandboxExecution(input: {
    patchProposalId: string;
    workspaceId: string;
    environmentImage: string;
    status: SandboxExecutionStatus;
    exitCode: number | null;
    resourceUsage: Record<string, unknown>;
    stdoutRedacted: string;
    stderrRedacted: string;
    completedAt: string | null;
  }): Promise<SandboxExecution> {
    const id = randomUUID();
    const res = await this.pool.query<{
      id: string;
      patch_proposal_id: string;
      workspace_id: string;
      environment_image: string;
      status: SandboxExecutionStatus;
      exit_code: number | null;
      resource_usage_json: Record<string, unknown>;
      stdout_redacted: string;
      stderr_redacted: string;
      started_at: Date;
      completed_at: Date | null;
    }>(
      `INSERT INTO sandbox_executions
         (id, patch_proposal_id, workspace_id, environment_image, status, exit_code,
          resource_usage_json, stdout_redacted, stderr_redacted, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
       RETURNING id, patch_proposal_id, workspace_id, environment_image, status, exit_code,
                 resource_usage_json, stdout_redacted, stderr_redacted, started_at, completed_at`,
      [
        id,
        input.patchProposalId,
        input.workspaceId,
        input.environmentImage,
        input.status,
        input.exitCode,
        JSON.stringify(input.resourceUsage),
        input.stdoutRedacted,
        input.stderrRedacted,
        input.completedAt,
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to create sandbox execution");
    return {
      id: row.id,
      patchProposalId: row.patch_proposal_id,
      workspaceId: row.workspace_id,
      environmentImage: row.environment_image,
      status: row.status,
      exitCode: row.exit_code,
      resourceUsage: row.resource_usage_json,
      stdoutRedacted: row.stdout_redacted,
      stderrRedacted: row.stderr_redacted,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    };
  }

  async findSandboxExecutionById(
    executionId: string,
  ): Promise<SandboxExecution | null> {
    const res = await this.pool.query<{
      id: string;
      patch_proposal_id: string;
      workspace_id: string;
      environment_image: string;
      status: SandboxExecutionStatus;
      exit_code: number | null;
      resource_usage_json: Record<string, unknown>;
      stdout_redacted: string;
      stderr_redacted: string;
      started_at: Date;
      completed_at: Date | null;
    }>(
      `SELECT id, patch_proposal_id, workspace_id, environment_image, status, exit_code,
              resource_usage_json, stdout_redacted, stderr_redacted, started_at, completed_at
       FROM sandbox_executions WHERE id = $1`,
      [executionId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      patchProposalId: row.patch_proposal_id,
      workspaceId: row.workspace_id,
      environmentImage: row.environment_image,
      status: row.status,
      exitCode: row.exit_code,
      resourceUsage: row.resource_usage_json,
      stdoutRedacted: row.stdout_redacted,
      stderrRedacted: row.stderr_redacted,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    };
  }
}

export class InMemoryPatchSandboxStore implements PatchSandboxStore {
  private readonly patches = new Map<string, PatchProposal>();
  private readonly executions = new Map<string, SandboxExecution>();

  async createPatchProposal(input: {
    workflowRunId: string;
    workspaceId: string;
    baseCommitSha: string;
    diffContent: string;
    diffSummary: string;
    targetFiles: string[];
  }): Promise<PatchProposal> {
    const patch: PatchProposal = {
      id: randomUUID(),
      workflowRunId: input.workflowRunId,
      workspaceId: input.workspaceId,
      baseCommitSha: input.baseCommitSha,
      diffContent: input.diffContent,
      diffSummary: input.diffSummary,
      targetFiles: input.targetFiles,
      status: "proposed",
      createdAt: new Date().toISOString(),
      approvedBy: null,
      approvedAt: null,
      rejectedBy: null,
      rejectedAt: null,
    };
    this.patches.set(patch.id, patch);
    return patch;
  }

  async findPatchProposalById(patchId: string): Promise<PatchProposal | null> {
    return this.patches.get(patchId) ?? null;
  }

  async approvePatchProposal(
    patchId: string,
    approvedBy: string,
  ): Promise<PatchProposal | null> {
    const existing = this.patches.get(patchId);
    if (!existing) return null;
    const updated: PatchProposal = {
      ...existing,
      status: "approved",
      approvedBy,
      approvedAt: new Date().toISOString(),
      rejectedBy: null,
      rejectedAt: null,
    };
    this.patches.set(patchId, updated);
    return updated;
  }

  async rejectPatchProposal(
    patchId: string,
    rejectedBy: string,
  ): Promise<PatchProposal | null> {
    const existing = this.patches.get(patchId);
    if (!existing) return null;
    const updated: PatchProposal = {
      ...existing,
      status: "rejected",
      rejectedBy,
      rejectedAt: new Date().toISOString(),
    };
    this.patches.set(patchId, updated);
    return updated;
  }

  async createSandboxExecution(input: {
    patchProposalId: string;
    workspaceId: string;
    environmentImage: string;
    status: SandboxExecutionStatus;
    exitCode: number | null;
    resourceUsage: Record<string, unknown>;
    stdoutRedacted: string;
    stderrRedacted: string;
    completedAt: string | null;
  }): Promise<SandboxExecution> {
    const execution: SandboxExecution = {
      id: randomUUID(),
      patchProposalId: input.patchProposalId,
      workspaceId: input.workspaceId,
      environmentImage: input.environmentImage,
      status: input.status,
      exitCode: input.exitCode,
      resourceUsage: input.resourceUsage,
      stdoutRedacted: input.stdoutRedacted,
      stderrRedacted: input.stderrRedacted,
      startedAt: new Date().toISOString(),
      completedAt: input.completedAt,
    };
    this.executions.set(execution.id, execution);
    return execution;
  }

  async findSandboxExecutionById(
    executionId: string,
  ): Promise<SandboxExecution | null> {
    return this.executions.get(executionId) ?? null;
  }
}
