CREATE TABLE IF NOT EXISTS evaluation_cases (
  id TEXT PRIMARY KEY,
  dataset_version TEXT NOT NULL,
  case_type TEXT NOT NULL,
  input_reference TEXT NOT NULL,
  expected_evidence JSONB NOT NULL,
  expected_outcome TEXT NOT NULL,
  labels_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS evaluation_results (
  id UUID PRIMARY KEY,
  evaluation_case_id TEXT NOT NULL REFERENCES evaluation_cases(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  retrieval_metrics_json JSONB NOT NULL,
  outcome TEXT NOT NULL,
  latency_ms INTEGER NOT NULL,
  token_usage_json JSONB NOT NULL,
  reviewer_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
