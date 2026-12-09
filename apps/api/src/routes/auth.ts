import { Router, type Response } from "express";
import {
  loginRequestSchema,
  registerRequestSchema,
  type AuthUser,
} from "@tracepilot/contracts";
import {
  DuplicateResourceError,
  type IdentityStore,
} from "@tracepilot/database";
import { HttpError } from "../errors.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";
import {
  formatClearSessionCookie,
  formatSessionCookie,
  generateSessionToken,
  hashPassword,
  SESSION_TTL_SECONDS,
  verifyPassword,
} from "../security/auth.js";

function toPublicUser(user: AuthUser): AuthUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function createAuthRouter(options: {
  store: IdentityStore;
  secureCookies: boolean;
}): Router {
  const { store, secureCookies } = options;
  const router = Router();

  router.post(
    "/register",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const parsed = registerRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsed.error.issues.map((i) => i.message).join("; "),
          );
        }

        const passwordHash = hashPassword(parsed.data.password);
        const user = await store.createUser({
          email: parsed.data.email,
          displayName: parsed.data.displayName,
          passwordHash,
        });

        const { rawToken, tokenHash } = generateSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
        await store.createSession({
          userId: user.id,
          tokenHash,
          expiresAt,
        });

        await store.recordAuditEvent({
          workspaceId: null,
          actorUserId: user.id,
          action: "user.registered",
          resourceType: "user",
          resourceId: user.id,
          requestId: req.requestId ?? "unknown",
          metadata: {},
        });

        res.setHeader(
          "Set-Cookie",
          formatSessionCookie(rawToken, {
            secure: secureCookies,
            maxAgeSeconds: SESSION_TTL_SECONDS,
          }),
        );
        res.status(201).json({ user: toPublicUser(user) });
      } catch (error) {
        if (error instanceof DuplicateResourceError) {
          next(new HttpError(409, "CONFLICT", error.message));
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/login",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const parsed = loginRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsed.error.issues.map((i) => i.message).join("; "),
          );
        }

        const user = await store.findUserByEmail(parsed.data.email);
        if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
          throw new HttpError(
            401,
            "INVALID_CREDENTIALS",
            "Invalid email or password",
          );
        }

        const { rawToken, tokenHash } = generateSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
        await store.createSession({
          userId: user.id,
          tokenHash,
          expiresAt,
        });

        await store.recordAuditEvent({
          workspaceId: null,
          actorUserId: user.id,
          action: "user.logged_in",
          resourceType: "user",
          resourceId: user.id,
          requestId: req.requestId ?? "unknown",
          metadata: {},
        });

        res.setHeader(
          "Set-Cookie",
          formatSessionCookie(rawToken, {
            secure: secureCookies,
            maxAgeSeconds: SESSION_TTL_SECONDS,
          }),
        );
        res.status(200).json({ user: toPublicUser(user) });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/logout",
    requireAuth(store),
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        if (req.sessionTokenHash) {
          await store.deleteSessionByTokenHash(req.sessionTokenHash);
        }
        if (req.authUser) {
          await store.recordAuditEvent({
            workspaceId: null,
            actorUserId: req.authUser.id,
            action: "user.logged_out",
            resourceType: "user",
            resourceId: req.authUser.id,
            requestId: req.requestId ?? "unknown",
            metadata: {},
          });
        }
        res.setHeader(
          "Set-Cookie",
          formatClearSessionCookie({ secure: secureCookies }),
        );
        res.status(200).json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/me",
    requireAuth(store),
    (req: AuthenticatedRequest, res: Response) => {
      res.status(200).json({ user: req.authUser });
    },
  );

  return router;
}
