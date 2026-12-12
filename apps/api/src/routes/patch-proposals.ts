import { Router, type Response } from "express";
import { z } from "zod";
import {
  createDraftPrRequestSchema,
  runSandboxTestsRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import { assertValidTransition } from "@tracepilot/agent-workflows";
import type {
  IdentityStore,
  IncidentStore,
  LogStore,
  PatchSandboxStore,
  PullRequestStore,
  RepositoryStore,
  WorkflowStore,
} from "@tracepilot/database";
import type {
  GitHubProviderClient,
  GitHubWriteClient,
} from "@tracepilot/github";
import { ToolGateway } from "@tracepilot/mcp";
import type { SandboxRunner } from "@tracepilot/sandbox-runner";
import { HttpError } from "../errors.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";

const uuidSchema = z.string().uuid();

const READ_ROLES = new Set<WorkspaceRole>([
  "workspace_owner",
  "admin",
  "engineer",
  "viewer",
]);
const WRITE_ROLES = new Set<WorkspaceRole>([
  "workspace_owner",
  "admin",
  "engineer",
]);

async function assertRole(
  identityStore: IdentityStore,
  workspaceId: string,
  userId: string,
  allowed: ReadonlySet<WorkspaceRole>,
): Promise<void> {
  const membership = await identityStore.getMembership(workspaceId, userId);
  if (
    !membership ||
    membership.status !== "active" ||
    !allowed.has(membership.role)
  ) {
    throw new HttpError(403, "FORBIDDEN", "Access denied");
  }
}

export function createPatchProposalsRouter(options: {
  identityStore: IdentityStore;
  patchSandboxStore: PatchSandboxStore;
  pullRequestStore: PullRequestStore;
  workflowStore: WorkflowStore;
  incidentStore: IncidentStore;
  repositoryStore: RepositoryStore;
  logStore: LogStore;
  githubClient: GitHubProviderClient;
  githubWriteClient: GitHubWriteClient;
  encryptionSecret: string;
  sandboxRunner: SandboxRunner;
  sandboxLimits: {
    maxCpu: number;
    maxMemoryMb: number;
    timeoutSeconds: number;
  };
}): Router {
  const {
    identityStore,
    patchSandboxStore,
    pullRequestStore,
    workflowStore,
    incidentStore,
    repositoryStore,
    logStore,
    githubClient,
    githubWriteClient,
    encryptionSecret,
    sandboxRunner,
    sandboxLimits,
  } = options;
  const router = Router();

  router.use(requireAuth(identityStore));

  router.get(
    "/:patchId",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["patchId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid patchId");

        const patch = await patchSandboxStore.findPatchProposalById(parsedId.data);
        if (!patch) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, patch.workspaceId, user.id, READ_ROLES);

        res.status(200).json({ patch });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:patchId/approve",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["patchId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid patchId");

        const patch = await patchSandboxStore.findPatchProposalById(parsedId.data);
        if (!patch) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, patch.workspaceId, user.id, WRITE_ROLES);

        if (patch.status === "rejected") {
          throw new HttpError(409, "PATCH_REJECTED", "Rejected patch cannot be approved");
        }

        const approved = await patchSandboxStore.approvePatchProposal(
          patch.id,
          user.id,
        );
        await identityStore.recordAuditEvent({
          workspaceId: patch.workspaceId,
          actorUserId: user.id,
          action: "patch_proposal.approved",
          resourceType: "patch_proposal",
          resourceId: patch.id,
          requestId: req.requestId ?? "unknown",
          metadata: {},
        });

        res.status(200).json({ patch: approved });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:patchId/reject",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["patchId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid patchId");

        const patch = await patchSandboxStore.findPatchProposalById(parsedId.data);
        if (!patch) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, patch.workspaceId, user.id, WRITE_ROLES);

        const rejected = await patchSandboxStore.rejectPatchProposal(
          patch.id,
          user.id,
        );
        await identityStore.recordAuditEvent({
          workspaceId: patch.workspaceId,
          actorUserId: user.id,
          action: "patch_proposal.rejected",
          resourceType: "patch_proposal",
          resourceId: patch.id,
          requestId: req.requestId ?? "unknown",
          metadata: {},
        });

        res.status(200).json({ patch: rejected });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:patchId/test-runs",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["patchId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid patchId");

        const patch = await patchSandboxStore.findPatchProposalById(parsedId.data);
        if (!patch) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, patch.workspaceId, user.id, WRITE_ROLES);

        if (patch.status !== "approved") {
          throw new HttpError(
            403,
            "APPROVAL_REQUIRED",
            "Explicit human approval of the patch proposal is required before running tests",
          );
        }

        const parsedBody = runSandboxTestsRequestSchema.safeParse(
          req.body ?? {},
        );
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        const run = await workflowStore.findWorkflowRunById(patch.workflowRunId);
        if (run && run.state === "awaiting_approval") {
          assertValidTransition(run.state, "executing_tests");
          await workflowStore.updateWorkflowRunState({
            runId: run.id,
            state: "executing_tests",
          });
        }

        const outcome = await sandboxRunner.execute({
          patchId: patch.id,
          baseCommitSha: patch.baseCommitSha,
          diffContent: patch.diffContent,
          testCommand: parsedBody.data.testCommand,
          maxCpu: sandboxLimits.maxCpu,
          maxMemoryMb: sandboxLimits.maxMemoryMb,
          timeoutSeconds: sandboxLimits.timeoutSeconds,
        });

        const execution = await patchSandboxStore.createSandboxExecution({
          patchProposalId: patch.id,
          workspaceId: patch.workspaceId,
          environmentImage: outcome.environmentImage,
          status: outcome.status,
          exitCode: outcome.exitCode,
          resourceUsage: outcome.resourceUsage,
          stdoutRedacted: outcome.stdoutRedacted,
          stderrRedacted: outcome.stderrRedacted,
          completedAt: outcome.completedAt,
        });

        if (run) {
          if (outcome.status === "passed" || outcome.status === "failed") {
            await workflowStore.updateWorkflowRunState({
              runId: run.id,
              state: "tests_completed",
            });
          } else if (outcome.status === "disabled") {
            await workflowStore.updateWorkflowRunState({
              runId: run.id,
              state: "awaiting_approval",
            });
          } else {
            await workflowStore.updateWorkflowRunState({
              runId: run.id,
              state: "failed",
              errorCode: "SANDBOX_INFRA_ERROR",
              completedAt: outcome.completedAt,
            });
          }
        }

        await identityStore.recordAuditEvent({
          workspaceId: patch.workspaceId,
          actorUserId: user.id,
          action: "sandbox_execution.completed",
          resourceType: "sandbox_execution",
          resourceId: execution.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            patchProposalId: patch.id,
            status: execution.status,
            exitCode: execution.exitCode,
          },
        });

        if (outcome.status === "disabled") {
          res.status(503).json({
            execution,
            error: {
              code: "SANDBOX_DISABLED",
              message: outcome.stderrRedacted,
              requestId: req.requestId ?? "unknown",
            },
          });
          return;
        }

        res.status(201).json({ execution });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:patchId/pr-approval-token",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["patchId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid patchId");

        const patch = await patchSandboxStore.findPatchProposalById(parsedId.data);
        if (!patch) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, patch.workspaceId, user.id, WRITE_ROLES);

        if (patch.status !== "approved") {
          throw new HttpError(
            403,
            "APPROVAL_REQUIRED",
            "Patch proposal must be approved before issuing a PR approval token",
          );
        }

        const run = await workflowStore.findWorkflowRunById(patch.workflowRunId);
        if (
          run &&
          (run.state === "tests_completed" || run.state === "awaiting_approval")
        ) {
          assertValidTransition(run.state, "awaiting_pr_approval");
          await workflowStore.updateWorkflowRunState({
            runId: run.id,
            state: "awaiting_pr_approval",
          });
        }

        const issued = await pullRequestStore.issueApprovalToken({
          workspaceId: patch.workspaceId,
          patchProposalId: patch.id,
          issuedToUserId: user.id,
        });

        await identityStore.recordAuditEvent({
          workspaceId: patch.workspaceId,
          actorUserId: user.id,
          action: "pr_approval_token.issued",
          resourceType: "patch_proposal",
          resourceId: patch.id,
          requestId: req.requestId ?? "unknown",
          metadata: { expiresAt: issued.expiresAt },
        });

        res.status(201).json({
          approvalToken: issued.rawToken,
          patchProposalId: issued.patchProposalId,
          expiresAt: issued.expiresAt,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:patchId/create-draft-pr",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["patchId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid patchId");

        const patch = await patchSandboxStore.findPatchProposalById(parsedId.data);
        if (!patch) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, patch.workspaceId, user.id, WRITE_ROLES);

        if (patch.status !== "approved") {
          throw new HttpError(
            403,
            "APPROVAL_REQUIRED",
            "Patch proposal must be approved before creating a draft PR",
          );
        }

        const parsedBody = createDraftPrRequestSchema.safeParse(req.body ?? {});
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        const existingPr = await pullRequestStore.findPullRequestByPatchId(
          patch.id,
        );
        if (existingPr) {
          throw new HttpError(
            409,
            "PR_ALREADY_EXISTS",
            "A draft pull request already exists for this patch proposal",
          );
        }

        const verification =
          await pullRequestStore.verifyAndConsumeApprovalToken({
            workspaceId: patch.workspaceId,
            patchProposalId: patch.id,
            userId: user.id,
            rawToken: parsedBody.data.approvalToken,
          });
        if (!verification.valid) {
          await identityStore.recordAuditEvent({
            workspaceId: patch.workspaceId,
            actorUserId: user.id,
            action: "pull_request.denied",
            resourceType: "patch_proposal",
            resourceId: patch.id,
            requestId: req.requestId ?? "unknown",
            metadata: { reason: verification.reason ?? "invalid_token" },
          });
          throw new HttpError(
            403,
            "APPROVAL_REQUIRED",
            verification.reason ?? "Invalid or expired approval token",
          );
        }

        const run = await workflowStore.findWorkflowRunById(patch.workflowRunId);
        if (!run) {
          throw new HttpError(404, "NOT_FOUND", "Workflow run not found");
        }
        const incident = await incidentStore.findIncidentById(run.incidentId);
        if (!incident) {
          throw new HttpError(404, "NOT_FOUND", "Incident not found");
        }
        const repo = await repositoryStore.findRepositoryById(
          incident.repositoryId,
        );
        if (!repo || repo.workspaceId !== patch.workspaceId || !repo.selected) {
          throw new HttpError(403, "FORBIDDEN", "Repository is not authorized");
        }

        const branchName =
          parsedBody.data.branchName ??
          `tracepilot/fix-${patch.id.slice(0, 8)}`;
        const prTitle =
          parsedBody.data.title ?? `TracePilot: ${incident.title}`;
        const prBody =
          parsedBody.data.body ??
          `${patch.diffSummary}\n\nBase commit: \`${patch.baseCommitSha}\`\n\n\`\`\`diff\n${patch.diffContent}\n\`\`\``;

        // Route both write operations through ToolGateway with request-verified token
        const verifiedToken = parsedBody.data.approvalToken;
        const gateway = new ToolGateway({
          identityStore,
          repositoryStore,
          logStore,
          githubClient,
          encryptionSecret,
          githubWriteExecutor: githubWriteClient,
          approvalVerifier: async ({ approvalToken }) => ({
            valid: approvalToken === verifiedToken,
          }),
        });

        const branchResult = await gateway.executeTool({
          workspaceId: patch.workspaceId,
          actorUserId: user.id,
          workflowState: "awaiting_pr_approval",
          requestId: req.requestId ?? "unknown",
          toolName: "github.create_branch",
          toolInput: {
            repositoryId: repo.id,
            branchName,
            baseCommitSha: patch.baseCommitSha,
          },
          approvalToken: verifiedToken,
        });
        if (!branchResult.ok) {
          throw new HttpError(
            502,
            "GITHUB_WRITE_FAILED",
            branchResult.error?.message ?? "Failed to create branch",
          );
        }

        const prResult = await gateway.executeTool({
          workspaceId: patch.workspaceId,
          actorUserId: user.id,
          workflowState: "awaiting_pr_approval",
          requestId: req.requestId ?? "unknown",
          toolName: "github.create_draft_pull_request",
          toolInput: {
            repositoryId: repo.id,
            headBranch: branchName,
            baseBranch: repo.defaultBranch,
            title: prTitle,
            body: prBody,
          },
          approvalToken: verifiedToken,
        });
        if (!prResult.ok) {
          throw new HttpError(
            502,
            "GITHUB_WRITE_FAILED",
            prResult.error?.message ?? "Failed to create draft pull request",
          );
        }

        const prData = prResult.data as { prNumber: number; url: string };
        const pullRequest = await pullRequestStore.createPullRequest({
          patchProposalId: patch.id,
          workspaceId: patch.workspaceId,
          providerPrId: String(prData.prNumber),
          branchName,
          url: prData.url,
          status: "draft",
          createdBy: user.id,
        });

        if (run.state === "awaiting_pr_approval") {
          assertValidTransition(run.state, "pr_created");
          await workflowStore.updateWorkflowRunState({
            runId: run.id,
            state: "pr_created",
            completedAt: new Date().toISOString(),
          });
        }

        await identityStore.recordAuditEvent({
          workspaceId: patch.workspaceId,
          actorUserId: user.id,
          action: "pull_request.draft_created",
          resourceType: "pull_request",
          resourceId: pullRequest.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            patchProposalId: patch.id,
            branchName,
            providerPrId: pullRequest.providerPrId,
          },
        });

        res.status(201).json({ pullRequest });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export function createSandboxExecutionsRouter(options: {
  identityStore: IdentityStore;
  patchSandboxStore: PatchSandboxStore;
}): Router {
  const { identityStore, patchSandboxStore } = options;
  const router = Router();

  router.use(requireAuth(identityStore));

  router.get(
    "/:executionId",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["executionId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid executionId");

        const execution = await patchSandboxStore.findSandboxExecutionById(
          parsedId.data,
        );
        if (!execution) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(
          identityStore,
          execution.workspaceId,
          user.id,
          READ_ROLES,
        );

        res.status(200).json({ execution });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
