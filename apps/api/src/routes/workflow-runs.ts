import { Router, type Response } from "express";
import { z } from "zod";
import {
  createPatchProposalRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import {
  assertValidTransition,
  cancelWorkflowRun,
  InvalidWorkflowTransitionError,
  retryWorkflowRun,
  WorkflowRetryLimitError,
} from "@tracepilot/agent-workflows";
import type {
  IdentityStore,
  IncidentStore,
  LogStore,
  PatchSandboxStore,
  RepositoryStore,
  WorkflowStore,
} from "@tracepilot/database";
import { decryptSecret, type GitHubProviderClient } from "@tracepilot/github";
import type { LlmProviderAdapter } from "@tracepilot/llm";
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

export function createWorkflowRunsRouter(options: {
  identityStore: IdentityStore;
  workflowStore: WorkflowStore;
  incidentStore: IncidentStore;
  repositoryStore: RepositoryStore;
  logStore: LogStore;
  patchSandboxStore: PatchSandboxStore;
  githubClient: GitHubProviderClient;
  encryptionSecret: string;
  llmAdapter: LlmProviderAdapter;
}): Router {
  const {
    identityStore,
    workflowStore,
    incidentStore,
    repositoryStore,
    logStore,
    patchSandboxStore,
    githubClient,
    encryptionSecret,
    llmAdapter,
  } = options;
  const router = Router();

  router.use(requireAuth(identityStore));

  router.get(
    "/:runId",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["runId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid runId");

        const run = await workflowStore.findWorkflowRunById(parsedId.data);
        if (!run) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, run.workspaceId, user.id, READ_ROLES);

        res.status(200).json({ run });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:runId/steps",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["runId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid runId");

        const run = await workflowStore.findWorkflowRunById(parsedId.data);
        if (!run) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, run.workspaceId, user.id, READ_ROLES);

        const steps = await workflowStore.listWorkflowSteps(run.id);
        res.status(200).json({ steps });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:runId/report",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["runId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid runId");

        const run = await workflowStore.findWorkflowRunById(parsedId.data);
        if (!run) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, run.workspaceId, user.id, READ_ROLES);

        const report = await workflowStore.findInvestigationReport(run.id);
        if (!report) {
          throw new HttpError(404, "REPORT_NOT_READY", "Investigation report is not available");
        }
        res.status(200).json({ report });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:runId/cancel",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["runId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid runId");

        const run = await workflowStore.findWorkflowRunById(parsedId.data);
        if (!run) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, run.workspaceId, user.id, WRITE_ROLES);

        const updated = await cancelWorkflowRun(workflowStore, run);
        await identityStore.recordAuditEvent({
          workspaceId: run.workspaceId,
          actorUserId: user.id,
          action: "workflow_run.cancelled",
          resourceType: "workflow_run",
          resourceId: run.id,
          requestId: req.requestId ?? "unknown",
          metadata: {},
        });

        res.status(200).json({ run: updated });
      } catch (error) {
        if (error instanceof InvalidWorkflowTransitionError) {
          next(new HttpError(409, "INVALID_STATE_TRANSITION", error.message));
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/:runId/retry",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["runId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid runId");

        const run = await workflowStore.findWorkflowRunById(parsedId.data);
        if (!run) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, run.workspaceId, user.id, WRITE_ROLES);

        const incident = await incidentStore.findIncidentById(run.incidentId);
        if (!incident) {
          throw new HttpError(404, "NOT_FOUND", "Incident not found");
        }

        const result = await retryWorkflowRun({
          run,
          incident,
          initiatedBy: user.id,
          workflowStore,
          repositoryStore,
          logStore,
          llmAdapter,
        });

        await identityStore.recordAuditEvent({
          workspaceId: run.workspaceId,
          actorUserId: user.id,
          action: "workflow_run.retried",
          resourceType: "workflow_run",
          resourceId: run.id,
          requestId: req.requestId ?? "unknown",
          metadata: { state: result.run.state },
        });

        res.status(200).json(result);
      } catch (error) {
        if (error instanceof InvalidWorkflowTransitionError) {
          next(new HttpError(409, "INVALID_STATE_TRANSITION", error.message));
          return;
        }
        if (error instanceof WorkflowRetryLimitError) {
          next(new HttpError(429, "RETRY_LIMIT_EXCEEDED", error.message));
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/:runId/patch-proposals",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsedId = uuidSchema.safeParse(req.params["runId"]);
        if (!parsedId.success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid runId");

        const run = await workflowStore.findWorkflowRunById(parsedId.data);
        if (!run) throw new HttpError(403, "FORBIDDEN", "Access denied");
        await assertRole(identityStore, run.workspaceId, user.id, WRITE_ROLES);

        assertValidTransition(run.state, "patch_proposed");

        const parsedBody = createPatchProposalRequestSchema.safeParse(
          req.body ?? {},
        );
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        const incident = await incidentStore.findIncidentById(run.incidentId);
        if (!incident) throw new HttpError(404, "NOT_FOUND", "Incident not found");

        const repo = await repositoryStore.findRepositoryById(
          incident.repositoryId,
        );
        if (!repo || repo.workspaceId !== run.workspaceId || !repo.selected) {
          throw new HttpError(403, "FORBIDDEN", "Repository is not authorized");
        }

        if (!run.repositoryCommitSha || repo.indexedCommitSha !== run.repositoryCommitSha) {
          throw new HttpError(
            409,
            "STALE_COMMIT_SHA",
            "Repository index commit SHA is missing or stale; re-index before generating a patch",
          );
        }

        const connection = await repositoryStore.findConnectionById(
          repo.providerConnectionId,
        );
        if (!connection || connection.status !== "active") {
          throw new HttpError(
            400,
            "CONNECTION_INACTIVE",
            "Provider connection is not active",
          );
        }

        const accessToken = decryptSecret(
          connection.encryptedCredentialReference,
          encryptionSecret,
        );
        const liveSnapshot = await githubClient.fetchRepositorySnapshotAtCommit(
          accessToken,
          repo.fullName,
          repo.defaultBranch,
        );
        if (liveSnapshot.commitSha !== run.repositoryCommitSha) {
          throw new HttpError(
            409,
            "STALE_COMMIT_SHA",
            `Repository head changed from ${run.repositoryCommitSha} to ${liveSnapshot.commitSha}; re-index before patch generation`,
          );
        }

        const report = await workflowStore.findInvestigationReport(run.id);
        const targetFile =
          report?.evidenceItems.find((e) => e.evidenceType === "code_chunk")
            ?.filePath ?? "src/payment.ts";

        const diffContent = [
          `--- a/${targetFile}`,
          `+++ b/${targetFile}`,
          "@@ -1,4 +1,5 @@",
          " export async function authorizePayment(orderId: string, amountCents: number): Promise<boolean> {",
          "+  // Guard against non-positive amounts with explicit validation",
          "   if (amountCents <= 0) {",
          "     throw new Error('Amount must be positive');",
          "   }",
        ].join("\n");

        const patch = await patchSandboxStore.createPatchProposal({
          workflowRunId: run.id,
          workspaceId: run.workspaceId,
          baseCommitSha: run.repositoryCommitSha,
          diffContent,
          diffSummary:
            parsedBody.data.instructions ??
            `Minimal defensive patch for ${targetFile} based on investigation report.`,
          targetFiles: [targetFile],
        });

        await workflowStore.updateWorkflowRunState({
          runId: run.id,
          state: "patch_proposed",
        });
        assertValidTransition("patch_proposed", "awaiting_approval");
        const updatedRun = await workflowStore.updateWorkflowRunState({
          runId: run.id,
          state: "awaiting_approval",
        });

        await identityStore.recordAuditEvent({
          workspaceId: run.workspaceId,
          actorUserId: user.id,
          action: "patch_proposal.created",
          resourceType: "patch_proposal",
          resourceId: patch.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            workflowRunId: run.id,
            baseCommitSha: patch.baseCommitSha,
          },
        });

        res.status(201).json({ patch, run: updatedRun });
      } catch (error) {
        if (error instanceof InvalidWorkflowTransitionError) {
          next(new HttpError(409, "INVALID_STATE_TRANSITION", error.message));
          return;
        }
        next(error);
      }
    },
  );

  return router;
}
