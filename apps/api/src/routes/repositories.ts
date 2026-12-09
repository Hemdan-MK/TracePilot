import { Router, type Response } from "express";
import { z } from "zod";
import {
  indexRepositoryRequestSchema,
  searchCodeChunksQuerySchema,
  selectRepositoryRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import type { IdentityStore, RepositoryStore } from "@tracepilot/database";
import {
  decryptSecret,
  type GitHubProviderClient,
} from "@tracepilot/github";
import { indexRepositorySnapshot } from "@tracepilot/repository-index";
import { HttpError } from "../errors.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";

const uuidSchema = z.string().uuid();

const READ_ROLES = new Set<WorkspaceRole>([
  "workspace_owner",
  "admin",
  "engineer",
  "viewer",
]);
const SELECT_ROLES = new Set<WorkspaceRole>(["workspace_owner", "admin"]);
const INDEX_ROLES = new Set<WorkspaceRole>([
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

export function createRepositoriesRouter(options: {
  identityStore: IdentityStore;
  repositoryStore: RepositoryStore;
  githubClient: GitHubProviderClient;
  encryptionSecret: string;
}): Router {
  const { identityStore, repositoryStore, githubClient, encryptionSecret } =
    options;
  const router = Router();

  router.use(requireAuth(identityStore));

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
      const repositories = await repositoryStore.listRepositoriesForWorkspace(
        parsedWs.data,
      );
      res.status(200).json({ repositories });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/:repositoryId/select",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const parsedRepoId = uuidSchema.safeParse(req.params["repositoryId"]);
        if (!parsedRepoId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid repositoryId");
        }
        const repo = await repositoryStore.findRepositoryById(
          parsedRepoId.data,
        );
        if (!repo) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        await assertRole(identityStore, repo.workspaceId, user.id, SELECT_ROLES);

        const parsedBody = selectRepositoryRequestSchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        const updated = await repositoryStore.setRepositorySelected(
          repo.id,
          parsedBody.data.selected,
        );
        await identityStore.recordAuditEvent({
          workspaceId: repo.workspaceId,
          actorUserId: user.id,
          action: "repository.selection_updated",
          resourceType: "repository",
          resourceId: repo.id,
          requestId: req.requestId ?? "unknown",
          metadata: { selected: parsedBody.data.selected },
        });

        res.status(200).json({ repository: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:repositoryId/index",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const parsedRepoId = uuidSchema.safeParse(req.params["repositoryId"]);
        if (!parsedRepoId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid repositoryId");
        }
        const repo = await repositoryStore.findRepositoryById(
          parsedRepoId.data,
        );
        if (!repo) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        await assertRole(identityStore, repo.workspaceId, user.id, INDEX_ROLES);

        if (!repo.selected) {
          throw new HttpError(
            400,
            "REPOSITORY_NOT_SELECTED",
            "Repository must be selected before indexing",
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

        const parsedBody = indexRepositoryRequestSchema.safeParse(req.body ?? {});
        if (!parsedBody.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedBody.error.issues.map((i) => i.message).join("; "),
          );
        }

        const ref = parsedBody.data.ref ?? repo.defaultBranch;
        const accessToken = decryptSecret(
          connection.encryptedCredentialReference,
          encryptionSecret,
        );

        await repositoryStore.updateRepositoryIndexStatus({
          repositoryId: repo.id,
          indexingStatus: "indexing",
          indexedCommitSha: repo.indexedCommitSha,
        });

        const snapshot = await githubClient.fetchRepositorySnapshotAtCommit(
          accessToken,
          repo.fullName,
          ref,
        );

        const indexed = indexRepositorySnapshot({
          commitSha: snapshot.commitSha,
          files: snapshot.files,
        });

        const persisted = await repositoryStore.replaceRepositoryIndex({
          workspaceId: repo.workspaceId,
          repositoryId: repo.id,
          commitSha: snapshot.commitSha,
          files: indexed.files,
          chunks: indexed.chunks,
        });

        const updatedRepo = await repositoryStore.updateRepositoryIndexStatus({
          repositoryId: repo.id,
          indexingStatus: "indexed",
          indexedCommitSha: snapshot.commitSha,
        });

        await identityStore.recordAuditEvent({
          workspaceId: repo.workspaceId,
          actorUserId: user.id,
          action: "repository.indexed",
          resourceType: "repository",
          resourceId: repo.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            commitSha: snapshot.commitSha,
            fileCount: persisted.files.length,
            chunkCount: persisted.chunks.length,
          },
        });

        res.status(200).json({
          repository: updatedRepo,
          commitSha: snapshot.commitSha,
          indexedFileCount: persisted.files.filter((f) => f.excludedReason === null)
            .length,
          excludedFileCount: persisted.files.filter(
            (f) => f.excludedReason !== null,
          ).length,
          chunkCount: persisted.chunks.length,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:repositoryId/chunks",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) {
          throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        }
        const parsedRepoId = uuidSchema.safeParse(req.params["repositoryId"]);
        if (!parsedRepoId.success) {
          throw new HttpError(400, "VALIDATION_ERROR", "Invalid repositoryId");
        }
        const repo = await repositoryStore.findRepositoryById(
          parsedRepoId.data,
        );
        if (!repo) {
          throw new HttpError(403, "FORBIDDEN", "Access denied");
        }
        await assertRole(identityStore, repo.workspaceId, user.id, READ_ROLES);

        if (!repo.selected) {
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Repository is not selected for this workspace",
          );
        }

        const parsedQuery = searchCodeChunksQuerySchema.safeParse(req.query);
        if (!parsedQuery.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsedQuery.error.issues.map((i) => i.message).join("; "),
          );
        }

        const chunks = await repositoryStore.searchCodeChunks(
          repo.workspaceId,
          repo.id,
          parsedQuery.data,
        );
        res.status(200).json({ chunks });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
