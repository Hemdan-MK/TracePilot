# TracePilot — Incident Response, Rollback, and Revocation Runbook

## 1. Revoke GitHub Access
1. Call `DELETE /api/v1/connections/:connectionId` as `workspace_owner` or `admin` to mark the connection `revoked` and wipe `encrypted_credential_reference`.
2. In GitHub Settings → Applications / OAuth Apps, revoke the installation or OAuth authorization for the compromised token.
3. Review `audit_events` for `provider_connection.*`, `mcp.tool_allowed`, and `pull_request.draft_created`.

## 2. Disable Write Tools & Sandbox Execution
- Set `SANDBOX_RUNTIME=disabled` in the environment and restart the API/worker processes; `DisabledSandboxRunner` blocks all code execution.
- Reject pending patch proposals via `POST /api/v1/patch-proposals/:patchId/reject`.
- Any active `approval_tokens` expire after 10 minutes or can be invalidated directly in PostgreSQL (`UPDATE approval_tokens SET consumed_at = NOW() WHERE consumed_at IS NULL`).

## 3. Rotate Credentials
1. Rotate `SESSION_SECRET` (invalidates all OAuth state signatures and triggers re-encryption of any new provider credentials).
2. Rotate `GITHUB_CLIENT_SECRET`, `LLM_API_KEY`, and database/Redis passwords.
3. Invalidate all active user sessions (`DELETE FROM sessions`).

## 4. Delete Indexed Repository and Log Data
- Deleting a workspace (`workspaces`), repository (`repositories`), or log source (`log_sources`) cascades to `repository_files`, `code_chunks`, `log_events`, `incidents`, `workflow_runs`, `evidence_items`, `patch_proposals`, and `pull_requests`.
