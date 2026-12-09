import { Router, type Response } from "express";
import {
  addWorkspaceMemberRequestSchema,
  createWorkspaceRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import {
  DuplicateResourceError,
  type IdentityStore,
} from "@tracepilot/database";
import { HttpError } from "../errors.js";
import {
  requireAuth,
  requireWorkspaceRole,
  type AuthenticatedRequest,
} from "../middleware/auth.js";

const ALL_ROLES: readonly WorkspaceRole[] = [
  "workspace_owner",
  "admin",
  "engineer",
  "viewer",
];

const MANAGER_ROLES: readonly WorkspaceRole[] = ["workspace_owner", "admin"];

function slugifyWorkspaceName(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base.length >= 2 ? base.slice(0, 64) : `ws-${Date.now()}`;
}

export function createWorkspacesRouter(store: IdentityStore): Router {
  const router = Router();

  router.use(requireAuth(store));

  router.get("/", async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const user = req.authUser;
      if (!user) {
        throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
      }
      const workspaces = await store.listWorkspacesForUser(user.id);
      res.status(200).json({ workspaces });
    } catch (error) {
      next(error);
    }
  });

  router.post("/", async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const user = req.authUser;
      if (!user) {
        throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
      }
      const parsed = createWorkspaceRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "VALIDATION_ERROR",
          parsed.error.issues.map((i) => i.message).join("; "),
        );
      }

      const slug = parsed.data.slug ?? slugifyWorkspaceName(parsed.data.name);
      const workspace = await store.createWorkspaceWithOwner({
        name: parsed.data.name,
        slug,
        ownerUserId: user.id,
      });

      await store.recordAuditEvent({
        workspaceId: workspace.id,
        actorUserId: user.id,
        action: "workspace.created",
        resourceType: "workspace",
        resourceId: workspace.id,
        requestId: req.requestId ?? "unknown",
        metadata: { slug: workspace.slug },
      });

      res.status(201).json({ workspace });
    } catch (error) {
      if (error instanceof DuplicateResourceError) {
        next(new HttpError(409, "CONFLICT", error.message));
        return;
      }
      next(error);
    }
  });

  router.get(
    "/:workspaceId",
    requireWorkspaceRole(store, ALL_ROLES),
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const membership = req.workspaceMembership;
        if (!membership) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        const workspace = await store.findWorkspaceById(
          membership.workspaceId,
        );
        if (!workspace) {
          throw new HttpError(404, "NOT_FOUND", "Workspace not found");
        }
        res.status(200).json({
          workspace: { ...workspace, role: membership.role },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:workspaceId/members",
    requireWorkspaceRole(store, ALL_ROLES),
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const membership = req.workspaceMembership;
        if (!membership) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        const members = await store.listMemberships(membership.workspaceId);
        res.status(200).json({ members });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:workspaceId/members",
    requireWorkspaceRole(store, MANAGER_ROLES),
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const actorMembership = req.workspaceMembership;
        const actor = req.authUser;
        if (!actorMembership || !actor) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }

        const parsed = addWorkspaceMemberRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsed.error.issues.map((i) => i.message).join("; "),
          );
        }

        if (
          parsed.data.role === "workspace_owner" &&
          actorMembership.role !== "workspace_owner"
        ) {
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a workspace_owner can assign the workspace_owner role",
          );
        }

        const targetUser = await store.findUserByEmail(parsed.data.email);
        if (!targetUser) {
          throw new HttpError(
            404,
            "USER_NOT_FOUND",
            "No user found with that email",
          );
        }

        const membership = await store.upsertMembership({
          workspaceId: actorMembership.workspaceId,
          userId: targetUser.id,
          role: parsed.data.role,
          status: parsed.data.status,
        });

        await store.recordAuditEvent({
          workspaceId: actorMembership.workspaceId,
          actorUserId: actor.id,
          action: "workspace_member.upserted",
          resourceType: "workspace_membership",
          resourceId: membership.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            targetUserId: targetUser.id,
            role: membership.role,
            status: membership.status,
          },
        });

        res.status(201).json({ membership });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:workspaceId/audit-events",
    requireWorkspaceRole(store, MANAGER_ROLES),
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const membership = req.workspaceMembership;
        if (!membership) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        const events = await store.listAuditEvents(membership.workspaceId);
        res.status(200).json({ events });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
