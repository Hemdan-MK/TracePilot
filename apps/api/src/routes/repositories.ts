import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { Router, type Response } from "express";
import { z } from "zod";
import {
  importGithubUrlRequestSchema,
  importLocalRepoRequestSchema,
  indexRepositoryRequestSchema,
  searchCodeChunksQuerySchema,
  selectRepositoryRequestSchema,
  type WorkspaceRole,
} from "@tracepilot/contracts";
import type { IdentityStore, RepositoryStore } from "@tracepilot/database";
import {
  decryptSecret,
  encryptSecret,
  fetchPublicGitHubRepoSnapshot,
  type GitHubProviderClient,
  type RepositorySnapshotFile,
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

  router.post(
    "/import-github-url",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsed = importGithubUrlRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsed.error.issues.map((i) => i.message).join("; "),
          );
        }

        await assertRole(
          identityStore,
          parsed.data.workspaceId,
          user.id,
          INDEX_ROLES,
        );

        let snapshot;
        try {
          snapshot = await fetchPublicGitHubRepoSnapshot(parsed.data.repoUrl);
        } catch (err) {
          throw new HttpError(
            400,
            "GITHUB_IMPORT_ERROR",
            err instanceof Error
              ? err.message
              : "Failed to fetch GitHub repository",
          );
        }
        const conn = await repositoryStore.createConnection({
          workspaceId: parsed.data.workspaceId,
          provider: "github",
          encryptedCredentialReference: encryptSecret(
            "public-repo",
            encryptionSecret,
          ),
          installationId: null,
          grantedScopes: ["public_repo:read"],
          createdBy: user.id,
        });

        const repo = await repositoryStore.upsertRepository({
          workspaceId: parsed.data.workspaceId,
          providerConnectionId: conn.id,
          providerRepositoryId: snapshot.providerRepositoryId,
          fullName: snapshot.fullName,
          defaultBranch: snapshot.defaultBranch,
        });
        await repositoryStore.setRepositorySelected(repo.id, true);

        const indexed = indexRepositorySnapshot({
          commitSha: snapshot.commitSha,
          files: snapshot.files,
        });
        const persisted = await repositoryStore.replaceRepositoryIndex({
          workspaceId: parsed.data.workspaceId,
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
          workspaceId: parsed.data.workspaceId,
          actorUserId: user.id,
          action: "repository.imported_github_url",
          resourceType: "repository",
          resourceId: repo.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            fullName: snapshot.fullName,
            commitSha: snapshot.commitSha,
            chunkCount: persisted.chunks.length,
          },
        });

        res.status(201).json({
          repository: updatedRepo,
          commitSha: snapshot.commitSha,
          chunkCount: persisted.chunks.length,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/import-local",
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const user = req.authUser;
        if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
        const parsed = importLocalRepoRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            parsed.error.issues.map((i) => i.message).join("; "),
          );
        }

        await assertRole(
          identityStore,
          parsed.data.workspaceId,
          user.id,
          INDEX_ROLES,
        );

        const rootDir = path.resolve(parsed.data.localPath);
        const rootStat = await stat(rootDir).catch(() => null);
        if (!rootStat || !rootStat.isDirectory()) {
          throw new HttpError(
            400,
            "INVALID_LOCAL_PATH",
            "localPath must be an existing directory",
          );
        }

        const files: RepositorySnapshotFile[] = [];
        const skipDirs = new Set([
          ".git",
          "node_modules",
          "dist",
          "build",
          ".next",
          "coverage",
        ]);

        async function walk(dir: string): Promise<void> {
          if (files.length >= 200) return;
          const entries = await readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (files.length >= 200) break;
            if (entry.isDirectory()) {
              if (!skipDirs.has(entry.name)) {
                await walk(path.join(dir, entry.name));
              }
              continue;
            }
            if (!entry.isFile()) continue;
            const fullPath = path.join(dir, entry.name);
            const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
            const fileStat = await stat(fullPath);
            if (fileStat.size > 256 * 1024) {
              files.push({ path: relPath, content: "", sizeBytes: fileStat.size });
              continue;
            }
            const content = await readFile(fullPath, "utf8");
            files.push({
              path: relPath,
              content,
              sizeBytes: fileStat.size,
            });
          }
        }

        await walk(rootDir);

        const treeHash = createHash("sha256")
          .update(
            files.map((f) => `${f.path}:${f.sizeBytes}`).join("\n"),
            "utf8",
          )
          .digest("hex");

        const repoName = parsed.data.name ?? path.basename(rootDir);
        const conn = await repositoryStore.createConnection({
          workspaceId: parsed.data.workspaceId,
          provider: "github",
          encryptedCredentialReference: encryptSecret(
            "local-workspace",
            encryptionSecret,
          ),
          installationId: "local",
          grantedScopes: ["local:read"],
          createdBy: user.id,
        });

        const repo = await repositoryStore.upsertRepository({
          workspaceId: parsed.data.workspaceId,
          providerConnectionId: conn.id,
          providerRepositoryId: `local-${treeHash.slice(0, 12)}`,
          fullName: `local/${repoName}`,
          defaultBranch: "main",
        });
        await repositoryStore.setRepositorySelected(repo.id, true);

        const indexed = indexRepositorySnapshot({
          commitSha: treeHash,
          files,
        });
        const persisted = await repositoryStore.replaceRepositoryIndex({
          workspaceId: parsed.data.workspaceId,
          repositoryId: repo.id,
          commitSha: treeHash,
          files: indexed.files,
          chunks: indexed.chunks,
        });
        const updatedRepo = await repositoryStore.updateRepositoryIndexStatus({
          repositoryId: repo.id,
          indexingStatus: "indexed",
          indexedCommitSha: treeHash,
        });

        await identityStore.recordAuditEvent({
          workspaceId: parsed.data.workspaceId,
          actorUserId: user.id,
          action: "repository.imported_local",
          resourceType: "repository",
          resourceId: repo.id,
          requestId: req.requestId ?? "unknown",
          metadata: {
            fullName: repo.fullName,
            commitSha: treeHash,
            chunkCount: persisted.chunks.length,
          },
        });

        res.status(201).json({
          repository: updatedRepo,
          commitSha: treeHash,
          chunkCount: persisted.chunks.length,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
