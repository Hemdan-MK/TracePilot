# TracePilot — Initial Data Model

## Identity and workspace

### users
- id, email, display_name, created_at, updated_at

### workspaces
- id, name, slug, created_at

### workspace_memberships
- id, workspace_id, user_id, role, status
- unique workspace_id + user_id

## GitHub connections

### provider_connections
- id, workspace_id, provider
- encrypted_credential_reference
- installation_id / provider_account_id
- status, granted_scopes, created_by, created_at, revoked_at

Do not store raw credentials in ordinary JSON columns or logs.

### repositories
- id, workspace_id, provider_connection_id
- provider_repository_id, full_name, default_branch
- selected, indexed_commit_sha, indexing_status
- created_at, updated_at

### repository_files
- id, workspace_id, repository_id
- commit_sha, path, language, content_hash
- content_reference or controlled content storage
- excluded_reason, indexed_at

### code_chunks
- id, workspace_id, repository_id, file_id
- chunk_index, start_line, end_line, content
- embedding, metadata_json

## Logs and incidents

### log_sources
- id, workspace_id, name, source_type, configuration_json
- status, created_at

### log_events
- id, workspace_id, log_source_id
- occurred_at, severity, service, environment
- trace_id, request_id, message_redacted
- source_file, source_line, metadata_json

### incidents
- id, workspace_id, title, description
- repository_id, log_source_id
- time_from, time_to, status, created_by, created_at

## Agent workflows

### workflow_runs
- id, workspace_id, incident_id, initiated_by
- workflow_type, state, repository_commit_sha
- started_at, completed_at, error_code

### workflow_steps
- id, workflow_run_id, step_key, state
- input_reference, output_reference
- attempt_count, started_at, completed_at

### evidence_items
- id, workflow_run_id, evidence_type
- source_reference, excerpt_redacted
- repository_commit_sha, file_path, start_line, end_line
- log_event_id, metadata_json

### investigation_reports
- id, workflow_run_id, summary
- findings_json, hypotheses_json, recommendations_json
- generated_at, reviewed_by, reviewed_at

### patch_proposals
- id, workflow_run_id, base_commit_sha
- patch_reference, diff_summary, status
- created_at, approved_by, approved_at

### sandbox_executions
- id, patch_proposal_id, environment_image
- status, exit_code, resource_usage_json
- stdout_reference, stderr_reference
- started_at, completed_at

### pull_requests
- id, patch_proposal_id, provider_pr_id
- url, status, created_by, created_at

## Audit and evaluation

### audit_events
- id, workspace_id, actor_user_id, action
- resource_type, resource_id, request_id, metadata_json, created_at

### evaluation_cases
- id, dataset_version, case_type, input_reference
- expected_evidence, expected_outcome, labels_json

### evaluation_results
- id, evaluation_case_id, model, prompt_version
- retrieval_metrics_json, outcome, latency_ms, token_usage_json
- reviewer_notes, created_at
