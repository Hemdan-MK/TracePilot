CREATE TABLE IF NOT EXISTS workflow_runs (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  initiated_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  workflow_type TEXT NOT NULL CHECK (workflow_type IN ('incident_investigation')),
  state TEXT NOT NULL CHECK (state IN (
    'created', 'validating', 'gathering_evidence', 'planning', 'investigating',
    'report_ready', 'patch_proposed', 'awaiting_approval', 'executing_tests',
    'tests_completed', 'awaiting_pr_approval', 'pr_created',
    'cancelled', 'failed', 'needs_input', 'expired'
  )),
  repository_commit_sha TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  error_code TEXT
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_workspace_incident
  ON workflow_runs(workspace_id, incident_id, started_at DESC);

CREATE TABLE IF NOT EXISTS workflow_steps (
  id UUID PRIMARY KEY,
  workflow_run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'running', 'completed', 'failed', 'skipped')),
  input_reference TEXT,
  output_reference TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_workflow_steps_run
  ON workflow_steps(workflow_run_id, started_at ASC);

CREATE TABLE IF NOT EXISTS evidence_items (
  id TEXT PRIMARY KEY,
  workflow_run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  evidence_type TEXT NOT NULL CHECK (evidence_type IN ('log_event', 'code_chunk', 'documentation')),
  source_reference TEXT NOT NULL,
  excerpt_redacted TEXT NOT NULL,
  repository_commit_sha TEXT,
  file_path TEXT,
  start_line INTEGER,
  end_line INTEGER,
  log_event_id UUID REFERENCES log_events(id) ON DELETE SET NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_evidence_items_run
  ON evidence_items(workflow_run_id);

CREATE TABLE IF NOT EXISTS investigation_reports (
  id UUID PRIMARY KEY,
  workflow_run_id UUID NOT NULL UNIQUE REFERENCES workflow_runs(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  findings_json JSONB NOT NULL,
  hypotheses_json JSONB NOT NULL,
  recommendations_json JSONB NOT NULL,
  unknowns_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ
);
