import { z } from "zod";
import type {
  McpToolErrorCode,
  McpToolName,
  McpToolResult,
  WorkflowState,
  WorkspaceRole,
} from "@tracepilot/contracts";
import type {
  IdentityStore,
  LogStore,
  RepositoryStore,
} from "@tracepilot/database";
import { decryptSecret, type GitHubProviderClient } from "@tracepilot/github";
import { redactLogMessage } from "@tracepilot/log-ingestion";

export const DEFAULT_TOOL_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_TOOL_OUTPUT_BYTES = 32 * 1024;

const READ_TOOLS: readonly McpToolName[] = [
  "github.get_repository_metadata",
  "github.list_branches",
  "github.get_file_at_commit",
  "github.search_code",
  "logs.search_events",
];

const WRITE_TOOLS = new Set<McpToolName>([
  "github.create_branch",
  "github.create_draft_pull_request",
]);

const STATE_TOOL_ALLOWLIST: Record<WorkflowState, ReadonlySet<McpToolName>> = {
  created: new Set(),
  validating: new Set(["github.get_repository_metadata"]),
  gathering_evidence: new Set(READ_TOOLS),
  planning: new Set(READ_TOOLS),
  investigating: new Set(READ_TOOLS),
  report_ready: new Set(READ_TOOLS),
  patch_proposed: new Set(READ_TOOLS),
  awaiting_approval: new Set(["github.get_repository_metadata"]),
  executing_tests: new Set(),
  tests_completed: new Set(["github.get_repository_metadata"]),
  awaiting_pr_approval: new Set([
    "github.get_repository_metadata",
    "github.create_branch",
    "github.create_draft_pull_request",
  ]),
  pr_created: new Set(["github.get_repository_metadata"]),
  cancelled: new Set(),
  failed: new Set(),
  needs_input: new Set(),
  expired: new Set(),
};

const READ_ROLES = new Set<WorkspaceRole>([
  "workspace_owner",
  "admin",
  "engineer",
  "viewer",
]);
const EXECUTE_ROLES = new Set<WorkspaceRole>([
  "workspace_owner",
  "admin",
  "engineer",
]);

const repoIdSchema = z.object({
  repositoryId: z.string().uuid(),
});

const getFileAtCommitSchema = z.object({
  repositoryId: z.string().uuid(),
  commitSha: z.string().min(7).max(64),
  path: z.string().min(1).max(512),
});

const searchCodeSchema = z.object({
  repositoryId: z.string().uuid(),
  q: z.string().min(1).max(200),
  limit: z.number().int().min(1).max(25).default(10),
});

const searchLogsSchema = z.object({
  logSourceId: z.string().uuid(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  severity: z
    .enum(["debug", "info", "warn", "error", "fatal", "unknown"])
    .optional(),
  traceId: z.string().max(128).optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

const createBranchSchema = z.object({
  repositoryId: z.string().uuid(),
  branchName: z
    .string()
    .regex(/^[a-zA-Z0-9._/-]{2,120}$/, "Invalid branch name"),
  baseCommitSha: z.string().min(7).max(64),
});

const createDraftPrSchema = z.object({
  repositoryId: z.string().uuid(),
  headBranch: z.string().min(2).max(120),
  baseBranch: z.string().min(1).max(120),
  title: z.string().min(3).max(200),
  body: z.string().min(1).max(8000),
});

export interface ApprovalTokenVerification {
  valid: boolean;
  reason?: string;
}

export type ApprovalTokenVerifier = (input: {
  workspaceId: string;
  actorUserId: string;
  toolName: McpToolName;
  approvalToken: string;
}) => Promise<ApprovalTokenVerification>;

export type GitHubWriteExecutor = {
  createBranch(input: {
    accessToken: string;
    fullName: string;
    branchName: string;
    baseCommitSha: string;
  }): Promise<{ branchName: string; sha: string }>;
  createDraftPullRequest(input: {
    accessToken: string;
    fullName: string;
    headBranch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<{ prNumber: number; url: string; draft: boolean }>;
};

export interface ToolGatewayOptions {
  identityStore: IdentityStore;
  repositoryStore: RepositoryStore;
  logStore: LogStore;
  githubClient: GitHubProviderClient;
  encryptionSecret: string;
  approvalVerifier?: ApprovalTokenVerifier;
  githubWriteExecutor?: GitHubWriteExecutor;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

function redactUnknown(value: unknown): unknown {
  if (typeof value === "string") {
    return redactLogMessage(value).redacted;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactUnknown(v);
    }
    return out;
  }
  return value;
}

function boundOutput(
  data: unknown,
  maxBytes: number,
): { data: unknown; truncated: boolean } {
  const redacted = redactUnknown(data);
  const serialized = JSON.stringify(redacted);
  if (Buffer.byteLength(serialized, "utf8") <= maxBytes) {
    return { data: redacted, truncated: false };
  }
  return {
    data: {
      truncatedPreview: serialized.slice(0, Math.max(256, maxBytes - 64)),
    },
    truncated: true,
  };
}

export function getAllowedToolsForState(
  state: WorkflowState,
): readonly McpToolName[] {
  return Array.from(STATE_TOOL_ALLOWLIST[state]);
}

export class ToolGateway {
  private readonly timeoutMs: number;
  private readonly maxOutputBytes: number;

  constructor(private readonly options: ToolGatewayOptions) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
    this.maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_TOOL_OUTPUT_BYTES;
  }

  private async audit(input: {
    workspaceId: string;
    actorUserId: string;
    requestId: string;
    toolName: McpToolName;
    outcome: "allowed" | "denied" | "error";
    reason?: string;
  }): Promise<void> {
    await this.options.identityStore.recordAuditEvent({
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: `mcp.tool_${input.outcome}`,
      resourceType: "mcp_tool",
      resourceId: input.toolName,
      requestId: input.requestId,
      metadata: input.reason ? { reason: input.reason } : {},
    });
  }

  private deny(
    toolName: McpToolName,
    code: McpToolErrorCode,
    message: string,
  ): McpToolResult {
    return {
      ok: false,
      toolName,
      truncated: false,
      error: { code, message },
    };
  }

  async executeTool(input: {
    workspaceId: string;
    actorUserId: string;
    workflowState: WorkflowState;
    requestId: string;
    toolName: McpToolName;
    toolInput: Record<string, unknown>;
    approvalToken?: string;
  }): Promise<McpToolResult> {
    const {
      workspaceId,
      actorUserId,
      workflowState,
      requestId,
      toolName,
      toolInput,
      approvalToken,
    } = input;

    const membership = await this.options.identityStore.getMembership(
      workspaceId,
      actorUserId,
    );
    const isWrite = WRITE_TOOLS.has(toolName);
    const allowedRoles = isWrite ? EXECUTE_ROLES : READ_ROLES;

    if (
      !membership ||
      membership.status !== "active" ||
      !allowedRoles.has(membership.role)
    ) {
      await this.audit({
        workspaceId,
        actorUserId,
        requestId,
        toolName,
        outcome: "denied",
        reason: "workspace_role_forbidden",
      });
      return this.deny(
        toolName,
        "FORBIDDEN",
        "Insufficient workspace permissions for this tool",
      );
    }

    if (!STATE_TOOL_ALLOWLIST[workflowState].has(toolName)) {
      await this.audit({
        workspaceId,
        actorUserId,
        requestId,
        toolName,
        outcome: "denied",
        reason: `disallowed_in_state:${workflowState}`,
      });
      return this.deny(
        toolName,
        "TOOL_NOT_ALLOWED_IN_STATE",
        `Tool ${toolName} is not allowlisted in state ${workflowState}`,
      );
    }

    if (isWrite) {
      if (!approvalToken || !this.options.approvalVerifier) {
        await this.audit({
          workspaceId,
          actorUserId,
          requestId,
          toolName,
          outcome: "denied",
          reason: "missing_approval_token",
        });
        return this.deny(
          toolName,
          "APPROVAL_REQUIRED",
          "Explicit human approval token is required for write tools",
        );
      }

      const verification = await this.options.approvalVerifier({
        workspaceId,
        actorUserId,
        toolName,
        approvalToken,
      });
      if (!verification.valid) {
        await this.audit({
          workspaceId,
          actorUserId,
          requestId,
          toolName,
          outcome: "denied",
          reason: verification.reason ?? "invalid_approval_token",
        });
        return this.deny(
          toolName,
          "APPROVAL_REQUIRED",
          verification.reason ?? "Invalid or expired approval token",
        );
      }
    }

    try {
      const rawData = await this.runWithTimeout(
        this.dispatchTool(workspaceId, toolName, toolInput),
      );
      const bounded = boundOutput(rawData, this.maxOutputBytes);
      await this.audit({
        workspaceId,
        actorUserId,
        requestId,
        toolName,
        outcome: "allowed",
      });
      return {
        ok: true,
        toolName,
        truncated: bounded.truncated,
        data: bounded.data,
      };
    } catch (error) {
      const code: McpToolErrorCode =
        error instanceof ToolGatewayError ? error.code : "INTERNAL_ERROR";
      const message =
        error instanceof Error ? error.message : "Tool execution failed";
      await this.audit({
        workspaceId,
        actorUserId,
        requestId,
        toolName,
        outcome: code === "FORBIDDEN" ? "denied" : "error",
        reason: code,
      });
      return this.deny(toolName, code, message);
    }
  }

  private async runWithTimeout<T>(promise: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => {
            reject(
              new ToolGatewayError(
                "TIMEOUT",
                `Tool timed out after ${this.timeoutMs}ms`,
              ),
            );
          }, this.timeoutMs);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private async assertAuthorizedRepository(
    workspaceId: string,
    repositoryId: string,
  ) {
    const repo = await this.options.repositoryStore.findRepositoryById(
      repositoryId,
    );
    if (!repo || repo.workspaceId !== workspaceId || !repo.selected) {
      throw new ToolGatewayError(
        "FORBIDDEN",
        "Repository is outside workspace scope or not selected",
      );
    }
    return repo;
  }

  private async dispatchTool(
    workspaceId: string,
    toolName: McpToolName,
    toolInput: Record<string, unknown>,
  ): Promise<unknown> {
    switch (toolName) {
      case "github.get_repository_metadata": {
        const parsed = repoIdSchema.safeParse(toolInput);
        if (!parsed.success) {
          throw new ToolGatewayError("VALIDATION_ERROR", parsed.error.message);
        }
        const repo = await this.assertAuthorizedRepository(
          workspaceId,
          parsed.data.repositoryId,
        );
        return {
          id: repo.id,
          fullName: repo.fullName,
          defaultBranch: repo.defaultBranch,
          indexedCommitSha: repo.indexedCommitSha,
          indexingStatus: repo.indexingStatus,
        };
      }

      case "github.list_branches": {
        const parsed = repoIdSchema.safeParse(toolInput);
        if (!parsed.success) {
          throw new ToolGatewayError("VALIDATION_ERROR", parsed.error.message);
        }
        const repo = await this.assertAuthorizedRepository(
          workspaceId,
          parsed.data.repositoryId,
        );
        return {
          repositoryId: repo.id,
          branches: [repo.defaultBranch],
        };
      }

      case "github.get_file_at_commit": {
        const parsed = getFileAtCommitSchema.safeParse(toolInput);
        if (!parsed.success) {
          throw new ToolGatewayError("VALIDATION_ERROR", parsed.error.message);
        }
        const repo = await this.assertAuthorizedRepository(
          workspaceId,
          parsed.data.repositoryId,
        );
        const conn = await this.options.repositoryStore.findConnectionById(
          repo.providerConnectionId,
        );
        if (!conn || conn.status !== "active") {
          throw new ToolGatewayError(
            "FORBIDDEN",
            "Provider connection is inactive",
          );
        }
        const accessToken = decryptSecret(
          conn.encryptedCredentialReference,
          this.options.encryptionSecret,
        );
        const snapshot =
          await this.options.githubClient.fetchRepositorySnapshotAtCommit(
            accessToken,
            repo.fullName,
            parsed.data.commitSha,
          );
        const file = snapshot.files.find((f) => f.path === parsed.data.path);
        if (!file) {
          throw new ToolGatewayError(
            "NOT_FOUND",
            `File ${parsed.data.path} not found at commit`,
          );
        }
        return {
          path: file.path,
          commitSha: snapshot.commitSha,
          content: file.content,
        };
      }

      case "github.search_code": {
        const parsed = searchCodeSchema.safeParse(toolInput);
        if (!parsed.success) {
          throw new ToolGatewayError("VALIDATION_ERROR", parsed.error.message);
        }
        const repo = await this.assertAuthorizedRepository(
          workspaceId,
          parsed.data.repositoryId,
        );
        const chunks = await this.options.repositoryStore.searchCodeChunks(
          workspaceId,
          repo.id,
          { q: parsed.data.q, limit: parsed.data.limit },
        );
        return {
          chunks: chunks.map((c) => ({
            path: c.path,
            commitSha: c.commitSha,
            startLine: c.startLine,
            endLine: c.endLine,
            content: c.content,
          })),
        };
      }

      case "logs.search_events": {
        const parsed = searchLogsSchema.safeParse(toolInput);
        if (!parsed.success) {
          throw new ToolGatewayError("VALIDATION_ERROR", parsed.error.message);
        }
        const logSource = await this.options.logStore.findLogSourceById(
          parsed.data.logSourceId,
        );
        if (!logSource || logSource.workspaceId !== workspaceId) {
          throw new ToolGatewayError(
            "FORBIDDEN",
            "Log source is outside workspace scope",
          );
        }
        const events = await this.options.logStore.queryLogEvents(
          workspaceId,
          logSource.id,
          {
            ...(parsed.data.from ? { from: parsed.data.from } : {}),
            ...(parsed.data.to ? { to: parsed.data.to } : {}),
            ...(parsed.data.severity ? { severity: parsed.data.severity } : {}),
            ...(parsed.data.traceId ? { traceId: parsed.data.traceId } : {}),
            limit: parsed.data.limit,
          },
        );
        return { events };
      }

      case "github.create_branch": {
        const parsed = createBranchSchema.safeParse(toolInput);
        if (!parsed.success) {
          throw new ToolGatewayError("VALIDATION_ERROR", parsed.error.message);
        }
        const repo = await this.assertAuthorizedRepository(
          workspaceId,
          parsed.data.repositoryId,
        );
        if (!this.options.githubWriteExecutor) {
          throw new ToolGatewayError(
            "INTERNAL_ERROR",
            "GitHub write executor is not configured",
          );
        }
        const conn = await this.options.repositoryStore.findConnectionById(
          repo.providerConnectionId,
        );
        if (!conn || conn.status !== "active") {
          throw new ToolGatewayError("FORBIDDEN", "Connection is inactive");
        }
        const accessToken = decryptSecret(
          conn.encryptedCredentialReference,
          this.options.encryptionSecret,
        );
        return this.options.githubWriteExecutor.createBranch({
          accessToken,
          fullName: repo.fullName,
          branchName: parsed.data.branchName,
          baseCommitSha: parsed.data.baseCommitSha,
        });
      }

      case "github.create_draft_pull_request": {
        const parsed = createDraftPrSchema.safeParse(toolInput);
        if (!parsed.success) {
          throw new ToolGatewayError("VALIDATION_ERROR", parsed.error.message);
        }
        const repo = await this.assertAuthorizedRepository(
          workspaceId,
          parsed.data.repositoryId,
        );
        if (!this.options.githubWriteExecutor) {
          throw new ToolGatewayError(
            "INTERNAL_ERROR",
            "GitHub write executor is not configured",
          );
        }
        const conn = await this.options.repositoryStore.findConnectionById(
          repo.providerConnectionId,
        );
        if (!conn || conn.status !== "active") {
          throw new ToolGatewayError("FORBIDDEN", "Connection is inactive");
        }
        const accessToken = decryptSecret(
          conn.encryptedCredentialReference,
          this.options.encryptionSecret,
        );
        return this.options.githubWriteExecutor.createDraftPullRequest({
          accessToken,
          fullName: repo.fullName,
          headBranch: parsed.data.headBranch,
          baseBranch: parsed.data.baseBranch,
          title: parsed.data.title,
          body: parsed.data.body,
        });
      }
    }
  }
}

class ToolGatewayError extends Error {
  constructor(
    readonly code: McpToolErrorCode,
    message: string,
  ) {
    super(message);
  }
}
