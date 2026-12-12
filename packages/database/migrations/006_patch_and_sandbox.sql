CREATE TABLE IF NOT EXISTS patch_proposals (
  id UUID PRIMARY KEY,
  workflow_run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  base_commit_sha TEXT NOT NULL,
  diff_content TEXT NOT NULL,
  diff_summary TEXT NOT NULL,
  target_files JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'approved', 'rejected')) DEFAULT 'proposed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  rejected_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_patch_proposals_run
  ON patch_proposals(workflow_run_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sandbox_executions (
  id UUID PRIMARY KEY,
  patch_proposal_id UUID NOT NULL REFERENCES patch_proposals(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  environment_image TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'passed', 'failed', 'infra_error', 'disabled')),
  exit_code INTEGER,
  resource_usage_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  stdout_redacted TEXT NOT NULL DEFAULT '',
  stderr_redacted TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sandbox_executions_patch
  ON sandbox_executions(patch_proposal_id, started_at DESC);
