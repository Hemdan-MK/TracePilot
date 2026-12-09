import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type {
  AuthUser,
  WorkspaceMembership,
  WorkspaceRole,
} from "@tracepilot/contracts";
import type { IdentityStore } from "@tracepilot/database";
import {
  hashSessionToken,
  parseCookies,
  SESSION_COOKIE_NAME,
} from "../security/auth.js";
import { HttpError } from "../errors.js";

const uuidSchema = z.string().uuid();

export interface AuthenticatedRequest extends Request {
  requestId?: string;
  authUser?: AuthUser;
  sessionTokenHash?: string;
  workspaceMembership?: WorkspaceMembership;
}

export function requireAuth(store: IdentityStore) {
  return async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const rawToken = cookies[SESSION_COOKIE_NAME];
      if (!rawToken) {
        next(new HttpError(401, "UNAUTHORIZED", "Authentication required"));
        return;
      }

      const tokenHash = hashSessionToken(rawToken);
      const found = await store.findSessionByTokenHash(tokenHash);
      if (!found) {
        next(new HttpError(401, "UNAUTHORIZED", "Invalid or expired session"));
        return;
      }

      if (new Date(found.session.expiresAt).getTime() <= Date.now()) {
        await store.deleteSessionByTokenHash(tokenHash);
        next(new HttpError(401, "UNAUTHORIZED", "Session expired"));
        return;
      }

      req.authUser = {
        id: found.user.id,
        email: found.user.email,
        displayName: found.user.displayName,
        createdAt: found.user.createdAt,
        updatedAt: found.user.updatedAt,
      };
      req.sessionTokenHash = tokenHash;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireWorkspaceRole(
  store: IdentityStore,
  allowedRoles: readonly WorkspaceRole[],
) {
  const allowedSet = new Set<WorkspaceRole>(allowedRoles);

  return async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.authUser) {
        next(new HttpError(401, "UNAUTHORIZED", "Authentication required"));
        return;
      }

      const parsedWorkspaceId = uuidSchema.safeParse(req.params["workspaceId"]);
      if (!parsedWorkspaceId.success) {
        next(new HttpError(400, "INVALID_WORKSPACE_ID", "Invalid workspaceId"));
        return;
      }

      const membership = await store.getMembership(
        parsedWorkspaceId.data,
        req.authUser.id,
      );

      if (!membership || membership.status !== "active") {
        next(
          new HttpError(
            403,
            "FORBIDDEN",
            "You do not have access to this workspace",
          ),
        );
        return;
      }

      if (!allowedSet.has(membership.role)) {
        next(
          new HttpError(
            403,
            "FORBIDDEN",
            "Insufficient workspace role for this action",
          ),
        );
        return;
      }

      req.workspaceMembership = membership;
      next();
    } catch (error) {
      next(error);
    }
  };
}
