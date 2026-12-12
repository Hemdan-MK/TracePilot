import { Router, type Response } from "express";
import { z } from "zod";
import {
  runSandboxTestsRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import { assertValidTransition } from "@tracepilot/agent-workflows";
import type {
  IdentityStore,
  PatchSandboxStore,
  WorkflowStore,
} from "@tracepilot/database";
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
  workflowStore: WorkflowStore;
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
    workflowStore,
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
