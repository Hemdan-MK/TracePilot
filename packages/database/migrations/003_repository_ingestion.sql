CREATE TABLE IF NOT EXISTS provider_connections (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('github')),
  encrypted_credential_reference TEXT NOT NULL,
  installation_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'error')) DEFAULT 'active',
  granted_scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_provider_connections_workspace_id
  ON provider_connections(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS repositories (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider_connection_id UUID NOT NULL REFERENCES provider_connections(id) ON DELETE CASCADE,
  provider_repository_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  default_branch TEXT NOT NULL,
  selected BOOLEAN NOT NULL DEFAULT FALSE,
  indexed_commit_sha TEXT,
  indexing_status TEXT NOT NULL CHECK (indexing_status IN ('pending', 'indexing', 'indexed', 'failed')) DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, provider_repository_id)
);

CREATE INDEX IF NOT EXISTS idx_repositories_workspace_selected
  ON repositories(workspace_id, selected);

CREATE TABLE IF NOT EXISTS repository_files (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,
  path TEXT NOT NULL,
  language TEXT,
  content_hash TEXT NOT NULL,
  excluded_reason TEXT,
  indexed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (repository_id, commit_sha, path)
);

CREATE TABLE IF NOT EXISTS code_chunks (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  file_id UUID NOT NULL REFERENCES repository_files(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,
  path TEXT NOT NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  start_line INTEGER NOT NULL CHECK (start_line > 0),
  end_line INTEGER NOT NULL CHECK (end_line >= start_line),
  content TEXT NOT NULL,
  embedding vector(1536),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_code_chunks_workspace_repo_commit
  ON code_chunks(workspace_id, repository_id, commit_sha);
