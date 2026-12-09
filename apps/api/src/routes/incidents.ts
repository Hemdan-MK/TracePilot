import { Router, type Response } from "express";
import { z } from "zod";
import {
  createIncidentRequestSchema,
  evidenceBundleRequestSchema,
  startInvestigationRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import { runInvestigationWorkflow } from "@tracepilot/agent-workflows";
import type {
  IdentityStore,
  IncidentStore,
  LogStore,
  RepositoryStore,
  WorkflowStore,
} from "@tracepilot/database";
import {
  buildEvidenceBundle,
  EvidenceRetrievalAccessError,
} from "@tracepilot/evidence-retrieval";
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

export function createIncidentsRouter(options: {
  identityStore: IdentityStore;
  incidentStore: IncidentStore;
  repositoryStore: RepositoryStore;
  logStore: LogStore;
  workflowStore: WorkflowStore;
  llmAdapter: LlmProviderAdapter;
}): Router {
  const {
    identityStore,
    incidentStore,
    repositoryStore,
    logStore,
    workflowStore,
    llmAdapter,
  } = options;
  const router = Router();

  router.use(requireAuth(identityStore));

  router.post("/", async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const user = req.authUser;
      if (!user) {
        throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
      }
      const parsed = createIncidentRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "VALIDATION_ERROR",
          parsed.error.issues.map((i) => i.message).join("; "),
        );
      }

      const data = parsed.data;
      await assertRole(identityStore, data.workspaceId, user.id, WRITE_ROLES);

      const repo = await repositoryStore.findRepositoryById(data.repositoryId);
      if (!repo || repo.workspaceId !== data.workspaceId || !repo.selected) {
        throw new HttpError(
          403,
          "FORBIDDEN",
          "Repository is not accessible or not selected for this workspace",
        );
      }

      const logSource = await logStore.findLogSourceById(data.logSourceId);
      if (!logSource || logSource.workspaceId !== data.workspaceId) {
        throw new HttpError(
          403,
          "FORBIDDEN",
          "Log source is not accessible for this workspace",
        );
      }

      const incident = await incidentStore.createIncident({
        workspaceId: data.workspaceId,
        title: data.title,
        description: data.description,
        repositoryId: data.repositoryId,
        logSourceId: data.logSourceId,
        timeFrom: data.timeFrom,
        timeTo: data.timeTo,
        createdBy: user.id,
      });

      await identityStore.recordAuditEvent({
        workspaceId: incident.workspaceId,
        actorUserId: user.id,
        action: "incident.created",
        resourceType: "incident",
        resourceId: incident.id,
        requestId: req.requestId ?? "unknown",
        metadata: {
          repositoryId: incident.repositoryId,
          logSourceId: incident.logSourceId,
        },
      });

      res.status(201).json({ incident });
    } catch (error) {
      next(error);
    }
  });

  router.get("/", async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const user = req.authUser;
      if (!user) {
        throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
      }
      const parsedWs = uuidSchema.safeParse(req.query["workspaceId"]);
      if (!parsedWs.success) {
        throw new HttpError(
          400,
          "VALIDATION_ERROR",
          "workspaceId query parameter must be a valid UUID",
        );
      }
      await assertRole(identityStore, parsedWs.data, user.id, READ_ROLES);
      const incidents = await incidentStore.listIncidentsForWorkspace(
        parsedWs.data,
      );
      res.status(200).json({ incidents });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    "/:incidentId",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const parsedId = uuidSchema.safeParse(req.params["incidentId"]);
        if (!parsedId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid incidentId");
        }
        const incident = await incidentStore.findIncidentById(parsedId.data);
        if (!incident) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        await assertRole(
          identityStore,
          incident.workspaceId,
          user.id,
          READ_ROLES,
        );
        res.status(200).json({ incident });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:incidentId/evidence-bundle",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const parsedId = uuidSchema.safeParse(req.params["incidentId"]);
        if (!parsedId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid incidentId");
        }
        const incident = await incidentStore.findIncidentById(parsedId.data);
        if (!incident) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        await assertRole(
          identityStore,
          incident.workspaceId,
          user.id,
          READ_ROLES,
        );

        const parsedBody = evidenceBundleRequestSchema.safeParse(req.body ?? {});
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        const bundle = await buildEvidenceBundle({
          workspaceId: incident.workspaceId,
          incident,
          repositoryStore,
          logStore,
          ...(parsedBody.data.question !== undefined
            ? { question: parsedBody.data.question }
            : {}),
          ...(parsedBody.data.traceId !== undefined
            ? { traceId: parsedBody.data.traceId }
            : {}),
          ...(parsedBody.data.service !== undefined
            ? { service: parsedBody.data.service }
            : {}),
          maxLogEvents: parsedBody.data.maxLogEvents,
          maxCodeChunks: parsedBody.data.maxCodeChunks,
        });

        res.status(200).json({ bundle });
      } catch (error) {
        if (error instanceof EvidenceRetrievalAccessError) {
          next(new HttpError(403, "FORBIDDEN", error.message));
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/:incidentId/investigations",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const parsedId = uuidSchema.safeParse(req.params["incidentId"]);
        if (!parsedId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid incidentId");
        }
        const incident = await incidentStore.findIncidentById(parsedId.data);
        if (!incident) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        await assertRole(
          identityStore,
          incident.workspaceId,
          user.id,
          WRITE_ROLES,
        );

        const parsedBody = startInvestigationRequestSchema.safeParse(
          req.body ?? {},
        );
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        const result = await runInvestigationWorkflow({
          workspaceId: incident.workspaceId,
          incident,
          initiatedBy: user.id,
          workflowStore,
          repositoryStore,
          logStore,
          llmAdapter,
          ...(parsedBody.data.question !== undefined
            ? { question: parsedBody.data.question }
            : {}),
          ...(parsedBody.data.traceId !== undefined
            ? { traceId: parsedBody.data.traceId }
            : {}),
          ...(parsedBody.data.service !== undefined
            ? { service: parsedBody.data.service }
            : {}),
        });

        await identityStore.recordAuditEvent({
          workspaceId: incident.workspaceId,
          actorUserId: user.id,
          action: "investigation.started",
          resourceType: "workflow_run",
          resourceId: result.run.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            incidentId: incident.id,
            state: result.run.state,
          },
        });

        res.status(201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
