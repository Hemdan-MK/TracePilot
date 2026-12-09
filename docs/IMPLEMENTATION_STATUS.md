# TracePilot Implementation Status

| Milestone | Status | Evidence / notes |
|---|---|---|
| 0. Foundation | Done | TypeScript npm workspaces, ESLint, Vitest (5 files, 14 tests), Docker Compose (`pgvector/pgvector:pg16`, `redis:7-alpine`), `config`/`contracts`/`database`/`observability` packages, `api`/`worker`/`web` skeletons, CI workflow |
| 1. Workspace and access | Done | SQL migration `001_workspace_and_access.sql` + migration runner, `PostgresIdentityStore` & `InMemoryIdentityStore`, scrypt password hashing, `HttpOnly` SHA-256 session cookies, server-side RBAC (`workspace_owner`, `admin`, `engineer`, `viewer`), audit events, web auth/workspace UI, 7 test files / 20 tests passing |
| 2. Synthetic log ingestion | Done | `@tracepilot/log-ingestion` parser/normalizer + pre-persistence secret redactor, SQL migration `002_log_ingestion.sql`, `PostgresLogStore` & `InMemoryLogStore`, `/api/v1/log-sources` endpoints with workspace isolation & RBAC, synthetic fixture tests, 9 test files / 25 tests passing |
| 3. Repository ingestion | Done | `@tracepilot/github` (AES-256-GCM token encryption, `FixtureGitHubProviderClient` & `HttpGitHubProviderClient`), `@tracepilot/repository-index` (`.gitignore` + exclusion policy + secret scan + line-aware chunking at fixed commit SHA), SQL migration `003_repository_ingestion.sql` & `RepositoryStore`, `/api/v1/connections` & `/api/v1/repositories` routes with workspace isolation/RBAC, 12 test files / 30 tests passing |
| 4. Evidence retrieval | Not started | |
| 5. Investigation workflow | Not started | |
| 6. MCP and tools | Not started | |
| 7. Patch proposal and sandbox | Not started | |
| 8. Draft PR workflow | Not started | |
| 9. Evaluation and portfolio release | Not started | |

## Decisions log
Record dated architecture and product decisions here.
- 2026-12-09: Selected `npm` workspaces (matching local Node 24 / npm 11 environment), `zod` for runtime env/contract validation, `pino` for structured JSON logging with built-in secret redaction, `pg` for PostgreSQL connectivity, Express for the API, Vite + React for the web dashboard, and Vitest for unit/integration testing.
- 2026-12-09: Kept `SANDBOX_RUNTIME=disabled` by default until isolated sandbox execution is implemented and verified in Milestone 7.
- 2026-12-09: Implemented password hashing using Node built-in `crypto.scryptSync` + `crypto.timingSafeEqual` and opaque `HttpOnly` session tokens stored as SHA-256 hashes in PostgreSQL (`sessions` table).
- 2026-12-09: Enforced server-side workspace isolation (`403 FORBIDDEN` for non-members/revoked members) and prevented `admin` from assigning `workspace_owner`.
- 2026-12-09: Bounded log uploads to 2 MB / 5,000 lines by default and applied deterministic pre-persistence secret redaction with explicit `inferredFields` and `missingFields` metadata.
- 2026-12-09: Encrypted GitHub OAuth tokens with AES-256-GCM before storage, bound OAuth state via HMAC-SHA256 to `(workspaceId, userId)`, and enforced static-only indexing with `.gitignore`, binary/generated/secret exclusions, and commit SHA provenance.

## Known limitations
Record incomplete, mocked, or deliberately deferred functionality here.
- Milestone 0: Database migrations/schema tables, Redis client integration in worker/API, authentication, and domain packages (`github`, `repository-index`, `log-ingestion`, `agent-workflows`, `mcp`, `llm`) are deferred to Milestones 1–8 per the roadmap.
- Milestone 0: Local Docker Compose services (`postgres`, `redis`) were validated via `docker compose config --quiet`; live container startup and DB integration tests against a running Postgres/Redis instance were not executed in this step.
- Milestone 1: API authorization and identity tests run against `InMemoryIdentityStore`; `PostgresIdentityStore` and `001_workspace_and_access.sql` were typechecked and built, but not executed against a live PostgreSQL instance in this step.
- Milestone 2: Log ingestion API tests run against `InMemoryLogStore`; `PostgresLogStore` and `002_log_ingestion.sql` were built and typechecked, not executed against a live PostgreSQL instance in this step.
- Milestone 3: Repository ingestion API tests run against `InMemoryRepositoryStore` and `FixtureGitHubProviderClient`; `PostgresRepositoryStore`, `003_repository_ingestion.sql`, and `HttpGitHubProviderClient` were built and typechecked, not executed against live PostgreSQL or GitHub API in this step.
- Milestone 3: Vector embeddings (`code_chunks.embedding`) are nullable in schema and deferred to Milestone 4.
