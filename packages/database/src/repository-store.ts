import { randomUUID } from "node:crypto";
import type {
  CodeChunk,
  ConnectionStatus,
  IndexingStatus,
  ProviderConnection,
  ProviderType,
  Repository,
  RepositoryFile,
  SearchCodeChunksQuery,
} from "@tracepilot/contracts";
import type { DatabasePool } from "./index.js";

export interface StoredProviderConnection extends ProviderConnection {
  encryptedCredentialReference: string;
}

export interface UpsertRepositoryInput {
  workspaceId: string;
  providerConnectionId: string;
  providerRepositoryId: string;
  fullName: string;
  defaultBranch: string;
}

export interface PersistIndexFileInput {
  path: string;
  commitSha: string;
  language: string | null;
  contentHash: string;
  excludedReason: string | null;
}

export interface PersistIndexChunkInput {
  filePath: string;
  commitSha: string;
  chunkIndex: number;
  startLine: number;
  endLine: number;
  content: string;
  metadata: Record<string, unknown>;
}

export interface RepositoryStore {
  createConnection(input: {
    workspaceId: string;
    provider: ProviderType;
    encryptedCredentialReference: string;
    installationId: string | null;
    grantedScopes: string[];
    createdBy: string;
  }): Promise<StoredProviderConnection>;
  findConnectionById(
    connectionId: string,
  ): Promise<StoredProviderConnection | null>;
  revokeConnection(connectionId: string): Promise<ProviderConnection | null>;

  upsertRepository(input: UpsertRepositoryInput): Promise<Repository>;
  listRepositoriesForWorkspace(workspaceId: string): Promise<Repository[]>;
  findRepositoryById(repositoryId: string): Promise<Repository | null>;
  setRepositorySelected(
    repositoryId: string,
    selected: boolean,
  ): Promise<Repository | null>;
  updateRepositoryIndexStatus(input: {
    repositoryId: string;
    indexingStatus: IndexingStatus;
    indexedCommitSha: string | null;
  }): Promise<Repository | null>;

  replaceRepositoryIndex(input: {
    workspaceId: string;
    repositoryId: string;
    commitSha: string;
    files: readonly PersistIndexFileInput[];
    chunks: readonly PersistIndexChunkInput[];
  }): Promise<{ files: RepositoryFile[]; chunks: CodeChunk[] }>;

  searchCodeChunks(
    workspaceId: string,
    repositoryId: string,
    query: SearchCodeChunksQuery,
  ): Promise<CodeChunk[]>;
}

export class PostgresRepositoryStore implements RepositoryStore {
  constructor(private readonly pool: DatabasePool) {}

  async createConnection(input: {
    workspaceId: string;
    provider: ProviderType;
    encryptedCredentialReference: string;
    installationId: string | null;
    grantedScopes: string[];
    createdBy: string;
  }): Promise<StoredProviderConnection> {
    const id = randomUUID();
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider: ProviderType;
      encrypted_credential_reference: string;
      installation_id: string | null;
      status: ConnectionStatus;
      granted_scopes: string[];
      created_by: string;
      created_at: Date;
      revoked_at: Date | null;
    }>(
      `INSERT INTO provider_connections
         (id, workspace_id, provider, encrypted_credential_reference, installation_id, granted_scopes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       RETURNING id, workspace_id, provider, encrypted_credential_reference, installation_id, status, granted_scopes, created_by, created_at, revoked_at`,
      [
        id,
        input.workspaceId,
        input.provider,
        input.encryptedCredentialReference,
        input.installationId,
        JSON.stringify(input.grantedScopes),
        input.createdBy,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error("Failed to create provider connection");
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      provider: row.provider,
      encryptedCredentialReference: row.encrypted_credential_reference,
      installationId: row.installation_id,
      status: row.status,
      grantedScopes: row.granted_scopes,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    };
  }

  async findConnectionById(
    connectionId: string,
  ): Promise<StoredProviderConnection | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider: ProviderType;
      encrypted_credential_reference: string;
      installation_id: string | null;
      status: ConnectionStatus;
      granted_scopes: string[];
      created_by: string;
      created_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT id, workspace_id, provider, encrypted_credential_reference, installation_id,
              status, granted_scopes, created_by, created_at, revoked_at
       FROM provider_connections WHERE id = $1`,
      [connectionId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      provider: row.provider,
      encryptedCredentialReference: row.encrypted_credential_reference,
      installationId: row.installation_id,
      status: row.status,
      grantedScopes: row.granted_scopes,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    };
  }

  async revokeConnection(
    connectionId: string,
  ): Promise<ProviderConnection | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider: ProviderType;
      installation_id: string | null;
      status: ConnectionStatus;
      granted_scopes: string[];
      created_by: string;
      created_at: Date;
      revoked_at: Date | null;
    }>(
      `UPDATE provider_connections
       SET status = 'revoked', revoked_at = NOW(), encrypted_credential_reference = 'REVOKED'
       WHERE id = $1
       RETURNING id, workspace_id, provider, installation_id, status, granted_scopes, created_by, created_at, revoked_at`,
      [connectionId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      provider: row.provider,
      installationId: row.installation_id,
      status: row.status,
      grantedScopes: row.granted_scopes,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    };
  }

  async upsertRepository(input: UpsertRepositoryInput): Promise<Repository> {
    const id = randomUUID();
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider_connection_id: string;
      provider_repository_id: string;
      full_name: string;
      default_branch: string;
      selected: boolean;
      indexed_commit_sha: string | null;
      indexing_status: IndexingStatus;
      created_at: Date;
      updated_at: Date;
    }>(
      `INSERT INTO repositories
         (id, workspace_id, provider_connection_id, provider_repository_id, full_name, default_branch)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (workspace_id, provider_repository_id)
       DO UPDATE SET
         provider_connection_id = EXCLUDED.provider_connection_id,
         full_name = EXCLUDED.full_name,
         default_branch = EXCLUDED.default_branch,
         updated_at = NOW()
       RETURNING id, workspace_id, provider_connection_id, provider_repository_id, full_name,
                 default_branch, selected, indexed_commit_sha, indexing_status, created_at, updated_at`,
      [
        id,
        input.workspaceId,
        input.providerConnectionId,
        input.providerRepositoryId,
        input.fullName,
        input.defaultBranch,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error("Failed to upsert repository");
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      providerConnectionId: row.provider_connection_id,
      providerRepositoryId: row.provider_repository_id,
      fullName: row.full_name,
      defaultBranch: row.default_branch,
      selected: row.selected,
      indexedCommitSha: row.indexed_commit_sha,
      indexingStatus: row.indexing_status,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async listRepositoriesForWorkspace(
    workspaceId: string,
  ): Promise<Repository[]> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider_connection_id: string;
      provider_repository_id: string;
      full_name: string;
      default_branch: string;
      selected: boolean;
      indexed_commit_sha: string | null;
      indexing_status: IndexingStatus;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, workspace_id, provider_connection_id, provider_repository_id, full_name,
              default_branch, selected, indexed_commit_sha, indexing_status, created_at, updated_at
       FROM repositories WHERE workspace_id = $1 ORDER BY full_name ASC`,
      [workspaceId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      providerConnectionId: row.provider_connection_id,
      providerRepositoryId: row.provider_repository_id,
      fullName: row.full_name,
      defaultBranch: row.default_branch,
      selected: row.selected,
      indexedCommitSha: row.indexed_commit_sha,
      indexingStatus: row.indexing_status,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  async findRepositoryById(repositoryId: string): Promise<Repository | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider_connection_id: string;
      provider_repository_id: string;
      full_name: string;
      default_branch: string;
      selected: boolean;
      indexed_commit_sha: string | null;
      indexing_status: IndexingStatus;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, workspace_id, provider_connection_id, provider_repository_id, full_name,
              default_branch, selected, indexed_commit_sha, indexing_status, created_at, updated_at
       FROM repositories WHERE id = $1`,
      [repositoryId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      providerConnectionId: row.provider_connection_id,
      providerRepositoryId: row.provider_repository_id,
      fullName: row.full_name,
      defaultBranch: row.default_branch,
      selected: row.selected,
      indexedCommitSha: row.indexed_commit_sha,
      indexingStatus: row.indexing_status,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async setRepositorySelected(
    repositoryId: string,
    selected: boolean,
  ): Promise<Repository | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider_connection_id: string;
      provider_repository_id: string;
      full_name: string;
      default_branch: string;
      selected: boolean;
      indexed_commit_sha: string | null;
      indexing_status: IndexingStatus;
      created_at: Date;
      updated_at: Date;
    }>(
      `UPDATE repositories SET selected = $2, updated_at = NOW() WHERE id = $1
       RETURNING id, workspace_id, provider_connection_id, provider_repository_id, full_name,
                 default_branch, selected, indexed_commit_sha, indexing_status, created_at, updated_at`,
      [repositoryId, selected],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      providerConnectionId: row.provider_connection_id,
      providerRepositoryId: row.provider_repository_id,
      fullName: row.full_name,
      defaultBranch: row.default_branch,
      selected: row.selected,
      indexedCommitSha: row.indexed_commit_sha,
      indexingStatus: row.indexing_status,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async updateRepositoryIndexStatus(input: {
    repositoryId: string;
    indexingStatus: IndexingStatus;
    indexedCommitSha: string | null;
  }): Promise<Repository | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      provider_connection_id: string;
      provider_repository_id: string;
      full_name: string;
      default_branch: string;
      selected: boolean;
      indexed_commit_sha: string | null;
      indexing_status: IndexingStatus;
      created_at: Date;
      updated_at: Date;
    }>(
      `UPDATE repositories
       SET indexing_status = $2, indexed_commit_sha = $3, updated_at = NOW()
       WHERE id = $1
       RETURNING id, workspace_id, provider_connection_id, provider_repository_id, full_name,
                 default_branch, selected, indexed_commit_sha, indexing_status, created_at, updated_at`,
      [input.repositoryId, input.indexingStatus, input.indexedCommitSha],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      providerConnectionId: row.provider_connection_id,
      providerRepositoryId: row.provider_repository_id,
      fullName: row.full_name,
      defaultBranch: row.default_branch,
      selected: row.selected,
      indexedCommitSha: row.indexed_commit_sha,
      indexingStatus: row.indexing_status,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async replaceRepositoryIndex(input: {
    workspaceId: string;
    repositoryId: string;
    commitSha: string;
    files: readonly PersistIndexFileInput[];
    chunks: readonly PersistIndexChunkInput[];
  }): Promise<{ files: RepositoryFile[]; chunks: CodeChunk[] }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "DELETE FROM code_chunks WHERE workspace_id = $1 AND repository_id = $2",
        [input.workspaceId, input.repositoryId],
      );
      await client.query(
        "DELETE FROM repository_files WHERE workspace_id = $1 AND repository_id = $2",
        [input.workspaceId, input.repositoryId],
      );

      const fileIdByPath = new Map<string, string>();
      const persistedFiles: RepositoryFile[] = [];

      for (const file of input.files) {
        const fileId = randomUUID();
        fileIdByPath.set(file.path, fileId);
        const res = await client.query<{
          id: string;
          workspace_id: string;
          repository_id: string;
          commit_sha: string;
          path: string;
          language: string | null;
          content_hash: string;
          excluded_reason: string | null;
          indexed_at: Date;
        }>(
          `INSERT INTO repository_files
             (id, workspace_id, repository_id, commit_sha, path, language, content_hash, excluded_reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, workspace_id, repository_id, commit_sha, path, language, content_hash, excluded_reason, indexed_at`,
          [
            fileId,
            input.workspaceId,
            input.repositoryId,
            file.commitSha,
            file.path,
            file.language,
            file.contentHash,
            file.excludedReason,
          ],
        );
        const row = res.rows[0];
        if (row) {
          persistedFiles.push({
            id: row.id,
            workspaceId: row.workspace_id,
            repositoryId: row.repository_id,
            commitSha: row.commit_sha,
            path: row.path,
            language: row.language,
            contentHash: row.content_hash,
            excludedReason: row.excluded_reason,
            indexedAt: row.indexed_at.toISOString(),
          });
        }
      }

      const persistedChunks: CodeChunk[] = [];
      for (const chunk of input.chunks) {
        const fileId = fileIdByPath.get(chunk.filePath);
        if (!fileId) continue;
        const chunkId = randomUUID();
        const res = await client.query<{
          id: string;
          workspace_id: string;
          repository_id: string;
          file_id: string;
          commit_sha: string;
          path: string;
          chunk_index: number;
          start_line: number;
          end_line: number;
          content: string;
          metadata_json: Record<string, unknown>;
        }>(
          `INSERT INTO code_chunks
             (id, workspace_id, repository_id, file_id, commit_sha, path, chunk_index, start_line, end_line, content, metadata_json)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
           RETURNING id, workspace_id, repository_id, file_id, commit_sha, path, chunk_index, start_line, end_line, content, metadata_json`,
          [
            chunkId,
            input.workspaceId,
            input.repositoryId,
            fileId,
            chunk.commitSha,
            chunk.filePath,
            chunk.chunkIndex,
            chunk.startLine,
            chunk.endLine,
            chunk.content,
            JSON.stringify(chunk.metadata),
          ],
        );
        const row = res.rows[0];
        if (row) {
          persistedChunks.push({
            id: row.id,
            workspaceId: row.workspace_id,
            repositoryId: row.repository_id,
            fileId: row.file_id,
            commitSha: row.commit_sha,
            path: row.path,
            chunkIndex: row.chunk_index,
            startLine: row.start_line,
            endLine: row.end_line,
            content: row.content,
            metadata: row.metadata_json,
          });
        }
      }

      await client.query("COMMIT");
      return { files: persistedFiles, chunks: persistedChunks };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async searchCodeChunks(
    workspaceId: string,
    repositoryId: string,
    query: SearchCodeChunksQuery,
  ): Promise<CodeChunk[]> {
    const conditions: string[] = [
      "workspace_id = $1",
      "repository_id = $2",
    ];
    const params: unknown[] = [workspaceId, repositoryId];

    if (query.pathPrefix) {
      params.push(`${query.pathPrefix}%`);
      conditions.push(`path LIKE $${params.length}`);
    }
    if (query.q) {
      params.push(`%${query.q}%`);
      conditions.push(
        `(content ILIKE $${params.length} OR path ILIKE $${params.length})`,
      );
    }

    params.push(query.limit);
    const limitParam = `$${params.length}`;

    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      repository_id: string;
      file_id: string;
      commit_sha: string;
      path: string;
      chunk_index: number;
      start_line: number;
      end_line: number;
      content: string;
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT id, workspace_id, repository_id, file_id, commit_sha, path,
              chunk_index, start_line, end_line, content, metadata_json
       FROM code_chunks
       WHERE ${conditions.join(" AND ")}
       ORDER BY path ASC, chunk_index ASC
       LIMIT ${limitParam}`,
      params,
    );

    return result.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      repositoryId: row.repository_id,
      fileId: row.file_id,
      commitSha: row.commit_sha,
      path: row.path,
      chunkIndex: row.chunk_index,
      startLine: row.start_line,
      endLine: row.end_line,
      content: row.content,
      metadata: row.metadata_json,
    }));
  }
}

export class InMemoryRepositoryStore implements RepositoryStore {
  private readonly connections = new Map<string, StoredProviderConnection>();
  private readonly repositories = new Map<string, Repository>();
  private readonly files = new Map<string, RepositoryFile[]>();
  private readonly chunks = new Map<string, CodeChunk[]>();

  async createConnection(input: {
    workspaceId: string;
    provider: ProviderType;
    encryptedCredentialReference: string;
    installationId: string | null;
    grantedScopes: string[];
    createdBy: string;
  }): Promise<StoredProviderConnection> {
    const conn: StoredProviderConnection = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      provider: input.provider,
      encryptedCredentialReference: input.encryptedCredentialReference,
      installationId: input.installationId,
      status: "active",
      grantedScopes: input.grantedScopes,
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
      revokedAt: null,
    };
    this.connections.set(conn.id, conn);
    return conn;
  }

  async findConnectionById(
    connectionId: string,
  ): Promise<StoredProviderConnection | null> {
    return this.connections.get(connectionId) ?? null;
  }

  async revokeConnection(
    connectionId: string,
  ): Promise<ProviderConnection | null> {
    const conn = this.connections.get(connectionId);
    if (!conn) return null;
    const updated: StoredProviderConnection = {
      ...conn,
      status: "revoked",
      revokedAt: new Date().toISOString(),
      encryptedCredentialReference: "REVOKED",
    };
    this.connections.set(connectionId, updated);
    return {
      id: updated.id,
      workspaceId: updated.workspaceId,
      provider: updated.provider,
      installationId: updated.installationId,
      status: updated.status,
      grantedScopes: updated.grantedScopes,
      createdBy: updated.createdBy,
      createdAt: updated.createdAt,
      revokedAt: updated.revokedAt,
    };
  }

  async upsertRepository(input: UpsertRepositoryInput): Promise<Repository> {
    for (const existing of this.repositories.values()) {
      if (
        existing.workspaceId === input.workspaceId &&
        existing.providerRepositoryId === input.providerRepositoryId
      ) {
        const updated: Repository = {
          ...existing,
          providerConnectionId: input.providerConnectionId,
          fullName: input.fullName,
          defaultBranch: input.defaultBranch,
          updatedAt: new Date().toISOString(),
        };
        this.repositories.set(updated.id, updated);
        return updated;
      }
    }
    const now = new Date().toISOString();
    const repo: Repository = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      providerConnectionId: input.providerConnectionId,
      providerRepositoryId: input.providerRepositoryId,
      fullName: input.fullName,
      defaultBranch: input.defaultBranch,
      selected: false,
      indexedCommitSha: null,
      indexingStatus: "pending",
      createdAt: now,
      updatedAt: now,
    };
    this.repositories.set(repo.id, repo);
    return repo;
  }

  async listRepositoriesForWorkspace(
    workspaceId: string,
  ): Promise<Repository[]> {
    return Array.from(this.repositories.values())
      .filter((r) => r.workspaceId === workspaceId)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  async findRepositoryById(repositoryId: string): Promise<Repository | null> {
    return this.repositories.get(repositoryId) ?? null;
  }

  async setRepositorySelected(
    repositoryId: string,
    selected: boolean,
  ): Promise<Repository | null> {
    const repo = this.repositories.get(repositoryId);
    if (!repo) return null;
    const updated: Repository = {
      ...repo,
      selected,
      updatedAt: new Date().toISOString(),
    };
    this.repositories.set(repositoryId, updated);
    return updated;
  }

  async updateRepositoryIndexStatus(input: {
    repositoryId: string;
    indexingStatus: IndexingStatus;
    indexedCommitSha: string | null;
  }): Promise<Repository | null> {
    const repo = this.repositories.get(input.repositoryId);
    if (!repo) return null;
    const updated: Repository = {
      ...repo,
      indexingStatus: input.indexingStatus,
      indexedCommitSha: input.indexedCommitSha,
      updatedAt: new Date().toISOString(),
    };
    this.repositories.set(input.repositoryId, updated);
    return updated;
  }

  async replaceRepositoryIndex(input: {
    workspaceId: string;
    repositoryId: string;
    commitSha: string;
    files: readonly PersistIndexFileInput[];
    chunks: readonly PersistIndexChunkInput[];
  }): Promise<{ files: RepositoryFile[]; chunks: CodeChunk[] }> {
    const now = new Date().toISOString();
    const fileIdByPath = new Map<string, string>();
    const persistedFiles: RepositoryFile[] = input.files.map((f) => {
      const id = randomUUID();
      fileIdByPath.set(f.path, id);
      return {
        id,
        workspaceId: input.workspaceId,
        repositoryId: input.repositoryId,
        commitSha: f.commitSha,
        path: f.path,
        language: f.language,
        contentHash: f.contentHash,
        excludedReason: f.excludedReason,
        indexedAt: now,
      };
    });

    const persistedChunks: CodeChunk[] = [];
    for (const c of input.chunks) {
      const fileId = fileIdByPath.get(c.filePath);
      if (!fileId) continue;
      persistedChunks.push({
        id: randomUUID(),
        workspaceId: input.workspaceId,
        repositoryId: input.repositoryId,
        fileId,
        commitSha: c.commitSha,
        path: c.filePath,
        chunkIndex: c.chunkIndex,
        startLine: c.startLine,
        endLine: c.endLine,
        content: c.content,
        metadata: c.metadata,
      });
    }

    this.files.set(input.repositoryId, persistedFiles);
    this.chunks.set(input.repositoryId, persistedChunks);
    return { files: persistedFiles, chunks: persistedChunks };
  }

  async searchCodeChunks(
    workspaceId: string,
    repositoryId: string,
    query: SearchCodeChunksQuery,
  ): Promise<CodeChunk[]> {
    const all = this.chunks.get(repositoryId) ?? [];
    const qLower = query.q?.toLowerCase();
    return all
      .filter((c) => {
        if (c.workspaceId !== workspaceId) return false;
        if (query.pathPrefix && !c.path.startsWith(query.pathPrefix)) {
          return false;
        }
        if (
          qLower &&
          !c.content.toLowerCase().includes(qLower) &&
          !c.path.toLowerCase().includes(qLower)
        ) {
          return false;
        }
        return true;
      })
      .slice(0, query.limit);
  }
}
