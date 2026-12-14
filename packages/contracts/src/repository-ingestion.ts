import { z } from "zod";

export const providerTypeSchema = z.enum(["github"]);
export type ProviderType = z.infer<typeof providerTypeSchema>;

export const connectionStatusSchema = z.enum(["active", "revoked", "error"]);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

export const indexingStatusSchema = z.enum([
  "pending",
  "indexing",
  "indexed",
  "failed",
]);
export type IndexingStatus = z.infer<typeof indexingStatusSchema>;

export const providerConnectionSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  provider: providerTypeSchema,
  installationId: z.string().nullable(),
  status: connectionStatusSchema,
  grantedScopes: z.array(z.string()),
  createdBy: z.string().uuid(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type ProviderConnection = z.infer<typeof providerConnectionSchema>;

export const repositorySchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  providerConnectionId: z.string().uuid(),
  providerRepositoryId: z.string(),
  fullName: z.string(),
  defaultBranch: z.string(),
  selected: z.boolean(),
  indexedCommitSha: z.string().nullable(),
  indexingStatus: indexingStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Repository = z.infer<typeof repositorySchema>;

export const repositoryFileSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  repositoryId: z.string().uuid(),
  commitSha: z.string(),
  path: z.string(),
  language: z.string().nullable(),
  contentHash: z.string(),
  excludedReason: z.string().nullable(),
  indexedAt: z.string(),
});
export type RepositoryFile = z.infer<typeof repositoryFileSchema>;

export const codeChunkSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  repositoryId: z.string().uuid(),
  fileId: z.string().uuid(),
  commitSha: z.string(),
  path: z.string(),
  chunkIndex: z.number().int().nonnegative(),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  content: z.string(),
  metadata: z.record(z.unknown()),
});
export type CodeChunk = z.infer<typeof codeChunkSchema>;

export const selectRepositoryRequestSchema = z.object({
  selected: z.boolean(),
});
export type SelectRepositoryRequest = z.infer<
  typeof selectRepositoryRequestSchema
>;

export const indexRepositoryRequestSchema = z.object({
  ref: z.string().trim().min(1).max(128).optional(),
});
export type IndexRepositoryRequest = z.infer<
  typeof indexRepositoryRequestSchema
>;

export const searchCodeChunksQuerySchema = z.object({
  q: z.string().trim().max(256).optional(),
  pathPrefix: z.string().trim().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type SearchCodeChunksQuery = z.infer<typeof searchCodeChunksQuerySchema>;

export const importGithubUrlRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  repoUrl: z.string().trim().min(3).max(500),
});
export type ImportGithubUrlRequest = z.infer<
  typeof importGithubUrlRequestSchema
>;

export const importLocalRepoRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  localPath: z.string().trim().min(1).max(500),
  name: z.string().trim().min(1).max(120).optional(),
});
export type ImportLocalRepoRequest = z.infer<
  typeof importLocalRepoRequestSchema
>;
