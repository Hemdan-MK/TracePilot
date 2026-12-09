import { Router, type Response } from "express";
import { z } from "zod";
import type { WorkspaceRole } from "@tracepilot/contracts";
import {
  cancelWorkflowRun,
  InvalidWorkflowTransitionError,
  retryWorkflowRun,
  WorkflowRetryLimitError,
} from "@tracepilot/agent-workflows";
import type {
  IdentityStore,
  IncidentStore,
  LogStore,
  RepositoryStore,
  WorkflowStore,
} from "@tracepilot/database";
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
  llmAdapter: LlmProviderAdapter;
}): Router {
  const {
    identityStore,
    workflowStore,
    incidentStore,
    repositoryStore,
    logStore,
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

  return router;
}
