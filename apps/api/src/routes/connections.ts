import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type Response } from "express";
import { z } from "zod";
import type { ProviderConnection, WorkspaceRole } from "@tracepilot/contracts";
import type { IdentityStore, RepositoryStore } from "@tracepilot/database";
import {
  encryptSecret,
  type GitHubProviderClient,
} from "@tracepilot/github";
import { HttpError } from "../errors.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";

const uuidSchema = z.string().uuid();
const MANAGER_ROLES = new Set<WorkspaceRole>(["workspace_owner", "admin"]);

interface OAuthStatePayload {
  workspaceId: string;
  userId: string;
  nonce: string;
  exp: number;
}

function signOAuthState(payload: OAuthStatePayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyOAuthState(
  state: string,
  secret: string,
): OAuthStatePayload | null {
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const encoded = parts[0];
  const sig = parts[1];
  if (!encoded || !sig) return null;

  const expectedSig = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as OAuthStatePayload;
    if (
      !parsed.workspaceId ||
      !parsed.userId ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function toPublicConnection(
  conn: ProviderConnection & { encryptedCredentialReference?: string },
): ProviderConnection {
  return {
    id: conn.id,
    workspaceId: conn.workspaceId,
    provider: conn.provider,
    installationId: conn.installationId,
    status: conn.status,
    grantedScopes: conn.grantedScopes,
    createdBy: conn.createdBy,
    createdAt: conn.createdAt,
    revokedAt: conn.revokedAt,
  };
}

export function createConnectionsRouter(options: {
  identityStore: IdentityStore;
  repositoryStore: RepositoryStore;
  githubClient: GitHubProviderClient;
  encryptionSecret: string;
}): Router {
  const { identityStore, repositoryStore, githubClient, encryptionSecret } =
    options;
  const router = Router();

  router.use(requireAuth(identityStore));

  router.get(
    "/github/start",
    async (req: AuthenticatedRequest, res: Response, next) => {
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

        const membership = await identityStore.getMembership(
          parsedWs.data,
          user.id,
        );
        if (
          !membership ||
          membership.status !== "active" ||
          !MANAGER_ROLES.has(membership.role)
        ) {
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only workspace_owner or admin can connect GitHub",
          );
        }

        const state = signOAuthState(
          {
            workspaceId: parsedWs.data,
            userId: user.id,
            nonce: randomBytes(16).toString("hex"),
            exp: Date.now() + 10 * 60 * 1000,
          },
          encryptionSecret,
        );

        const authorizeUrl = githubClient.buildAuthorizeUrl(state);
        res.status(200).json({ authorizeUrl, state });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/github/callback",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const code =
          typeof req.query["code"] === "string" ? req.query["code"] : "";
        const stateRaw =
          typeof req.query["state"] === "string" ? req.query["state"] : "";

        if (!code || !stateRaw) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            "Missing code or state parameter",
          );
        }

        const state = verifyOAuthState(stateRaw, encryptionSecret);
        if (!state || state.userId !== user.id) {
          throw new HttpError(
            403,
            "INVALID_OAUTH_STATE",
            "Invalid or expired OAuth state",
          );
        }

        const membership = await identityStore.getMembership(
          state.workspaceId,
          user.id,
        );
        if (
          !membership ||
          membership.status !== "active" ||
          !MANAGER_ROLES.has(membership.role)
        ) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }

        const tokenResult = await githubClient.exchangeCodeForToken(code);
        const encryptedCredentialReference = encryptSecret(
          tokenResult.accessToken,
          encryptionSecret,
        );

        const connection = await repositoryStore.createConnection({
          workspaceId: state.workspaceId,
          provider: "github",
          encryptedCredentialReference,
          installationId: tokenResult.installationId,
          grantedScopes: tokenResult.scopes,
          createdBy: user.id,
        });

        const remoteRepos = await githubClient.listRepositories(
          tokenResult.accessToken,
        );
        const repositories = [];
        for (const repo of remoteRepos) {
          const saved = await repositoryStore.upsertRepository({
            workspaceId: state.workspaceId,
            providerConnectionId: connection.id,
            providerRepositoryId: repo.providerRepositoryId,
            fullName: repo.fullName,
            defaultBranch: repo.defaultBranch,
          });
          repositories.push(saved);
        }

        await identityStore.recordAuditEvent({
          workspaceId: state.workspaceId,
          actorUserId: user.id,
          action: "provider_connection.created",
          resourceType: "provider_connection",
          resourceId: connection.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            provider: "github",
            scopes: tokenResult.scopes,
            repositoryCount: repositories.length,
          },
        });

        res.status(201).json({
          connection: toPublicConnection(connection),
          repositories,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/:connectionId",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const parsedId = uuidSchema.safeParse(req.params["connectionId"]);
        if (!parsedId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid connectionId");
        }

        const existing = await repositoryStore.findConnectionById(
          parsedId.data,
        );
        if (!existing) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }

        const membership = await identityStore.getMembership(
          existing.workspaceId,
          user.id,
        );
        if (
          !membership ||
          membership.status !== "active" ||
          !MANAGER_ROLES.has(membership.role)
        ) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }

        const revoked = await repositoryStore.revokeConnection(existing.id);
        await identityStore.recordAuditEvent({
          workspaceId: existing.workspaceId,
          actorUserId: user.id,
          action: "provider_connection.revoked",
          resourceType: "provider_connection",
          resourceId: existing.id,
          requestId: req.requestId ?? "unknown",
          metadata: { provider: existing.provider },
        });

        res.status(200).json({ connection: revoked });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
