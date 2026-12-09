CREATE TABLE IF NOT EXISTS log_sources (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('synthetic_upload', 'uploaded_file')),
  configuration_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')) DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_log_sources_workspace_id
  ON log_sources(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS log_events (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  log_source_id UUID NOT NULL REFERENCES log_sources(id) ON DELETE CASCADE,
  occurred_at TIMESTAMPTZ NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('debug', 'info', 'warn', 'error', 'fatal', 'unknown')),
  service TEXT,
  environment TEXT,
  trace_id TEXT,
  request_id TEXT,
  message_redacted TEXT NOT NULL,
  source_file TEXT NOT NULL,
  source_line INTEGER NOT NULL CHECK (source_line > 0),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_log_events_workspace_source_time
  ON log_events(workspace_id, log_source_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_log_events_trace_id
  ON log_events(workspace_id, trace_id)
  WHERE trace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_log_events_service_severity
  ON log_events(workspace_id, log_source_id, service, severity);
