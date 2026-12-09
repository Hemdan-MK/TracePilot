CREATE TABLE IF NOT EXISTS incidents (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE RESTRICT,
  log_source_id UUID NOT NULL REFERENCES log_sources(id) ON DELETE RESTRICT,
  time_from TIMESTAMPTZ NOT NULL,
  time_to TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'investigating', 'resolved', 'closed')) DEFAULT 'open',
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_incidents_workspace_created
  ON incidents(workspace_id, created_at DESC);
