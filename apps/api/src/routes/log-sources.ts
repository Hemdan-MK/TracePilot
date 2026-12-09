import { Router, type Response } from "express";
import { z } from "zod";
import {
  createLogSourceRequestSchema,
  queryLogEventsSchema,
  uploadLogsRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import type { IdentityStore, LogStore } from "@tracepilot/database";
import {
  LogUploadLimitError,
  parseAndRedactLogs,
} from "@tracepilot/log-ingestion";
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

async function assertWorkspaceMembership(
  identityStore: IdentityStore,
  workspaceId: string,
  userId: string,
  allowedRoles: ReadonlySet<WorkspaceRole>,
): Promise<void> {
  const membership = await identityStore.getMembership(workspaceId, userId);
  if (
    !membership ||
    membership.status !== "active" ||
    !allowedRoles.has(membership.role)
  ) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "You do not have permission to access this workspace resource",
    );
  }
}

export function createLogSourcesRouter(options: {
  identityStore: IdentityStore;
  logStore: LogStore;
}): Router {
  const { identityStore, logStore } = options;
  const router = Router();

  router.use(requireAuth(identityStore));

  router.post("/", async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const user = req.authUser;
      if (!user) {
        throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsed = createLogSourceRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "VALIDATION_ERROR",
          parsed.error.issues.map((i) => i.message).join("; "),
        );
      }

      await assertWorkspaceMembership(
        identityStore,
        parsed.data.workspaceId,
        user.id,
        WRITE_ROLES,
      );

      const logSource = await logStore.createLogSource({
        workspaceId: parsed.data.workspaceId,
        name: parsed.data.name,
        sourceType: parsed.data.sourceType,
        configuration: parsed.data.configuration,
      });

      await identityStore.recordAuditEvent({
        workspaceId: logSource.workspaceId,
        actorUserId: user.id,
        action: "log_source.created",
        resourceType: "log_source",
        resourceId: logSource.id,
        requestId: req.requestId ?? "unknown",
        metadata: {
          name: logSource.name,
          sourceType: logSource.sourceType,
        },
      });

      res.status(201).json({ logSource });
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

      await assertWorkspaceMembership(
        identityStore,
        parsedWs.data,
        user.id,
        READ_ROLES,
      );

      const logSources = await logStore.listLogSourcesForWorkspace(
        parsedWs.data,
      );
      res.status(200).json({ logSources });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/:sourceId/uploads",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }

        const parsedSourceId = uuidSchema.safeParse(req.params["sourceId"]);
        if (!parsedSourceId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid sourceId");
        }

        const logSource = await logStore.findLogSourceById(parsedSourceId.data);
        if (!logSource) {
          throw new HttpError(
            403,
            "FORBIDDEN",
            "You do not have permission to access this log source",
          );
        }

        await assertWorkspaceMembership(
          identityStore,
          logSource.workspaceId,
          user.id,
          WRITE_ROLES,
        );

        const parsedBody = uploadLogsRequestSchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        let parsedLogs;
        try {
          parsedLogs = parseAndRedactLogs({
            sourceFile: parsedBody.data.sourceFile,
            content: parsedBody.data.content,
            ...(parsedBody.data.defaultService !== undefined
              ? { defaultService: parsedBody.data.defaultService }
              : {}),
            ...(parsedBody.data.defaultEnvironment !== undefined
              ? { defaultEnvironment: parsedBody.data.defaultEnvironment }
              : {}),
            ...(parsedBody.data.fallbackTimestamp !== undefined
              ? { fallbackTimestamp: parsedBody.data.fallbackTimestamp }
              : {}),
          });
        } catch (error) {
          if (error instanceof LogUploadLimitError) {
            throw new HttpError(413, "PAYLOAD_TOO_LARGE", error.message);
          }
          throw error;
        }

        const insertedEvents = await logStore.insertLogEvents({
          workspaceId: logSource.workspaceId,
          logSourceId: logSource.id,
          events: parsedLogs.events.map((evt) => ({
            occurredAt: evt.occurredAt,
            severity: evt.severity,
            service: evt.service,
            environment: evt.environment,
            traceId: evt.traceId,
            requestId: evt.requestId,
            messageRedacted: evt.messageRedacted,
            sourceFile: evt.sourceFile,
            sourceLine: evt.sourceLine,
            metadata: evt.metadata,
          })),
        });

        await identityStore.recordAuditEvent({
          workspaceId: logSource.workspaceId,
          actorUserId: user.id,
          action: "log_source.uploaded",
          resourceType: "log_source",
          resourceId: logSource.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            sourceFile: parsedBody.data.sourceFile,
            ingestedCount: insertedEvents.length,
            redactedEventCount: parsedLogs.redactedEventCount,
          },
        });

        res.status(201).json({
          ingestedCount: insertedEvents.length,
          skippedEmptyLines: parsedLogs.skippedEmptyLines,
          redactedEventCount: parsedLogs.redactedEventCount,
          events: insertedEvents,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:sourceId/events",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }

        const parsedSourceId = uuidSchema.safeParse(req.params["sourceId"]);
        if (!parsedSourceId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid sourceId");
        }

        const logSource = await logStore.findLogSourceById(parsedSourceId.data);
        if (!logSource) {
          throw new HttpError(
            403,
            "FORBIDDEN",
            "You do not have permission to access this log source",
          );
        }

        await assertWorkspaceMembership(
          identityStore,
          logSource.workspaceId,
          user.id,
          READ_ROLES,
        );

        const parsedQuery = queryLogEventsSchema.safeParse(req.query);
        if (!parsedQuery.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedQuery.error.issues.map((i) => i.message).join("; "),
          );
        }

        const events = await logStore.queryLogEvents(
          logSource.workspaceId,
          logSource.id,
          parsedQuery.data,
        );

        res.status(200).json({ events });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
