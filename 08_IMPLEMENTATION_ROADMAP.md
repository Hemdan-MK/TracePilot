# TracePilot — Implementation Roadmap

Build this project using synthetic data first. Add real GitHub integration after the core workflow is reliable.

## Milestone 0 — Foundation
- TypeScript workspace, lint, typecheck, tests
- Docker Compose, PostgreSQL/pgvector, Redis
- API, web, worker skeletons
- structured logs, request IDs, CI

Exit: clean clone starts locally and checks pass.

## Milestone 1 — Workspace and access
- users, workspaces, memberships, roles
- session/authentication
- audit events
- workspace authorization tests

Exit: workspace isolation tests pass.

## Milestone 2 — Synthetic log ingestion
- upload synthetic logs
- parse and normalize fields
- redact secrets
- query events by time, service, severity, trace ID

Exit: fixture datasets ingest deterministically with line references.

## Milestone 3 — Repository ingestion
- connect test GitHub App
- select repositories
- index selected files at fixed commit SHA
- exclude generated files and likely secrets
- persist file/chunk provenance

Exit: retrieve source snippets with correct path, commit and line references.

## Milestone 4 — Evidence retrieval
- combine log search and code retrieval
- create evidence bundle
- enforce workspace/repository filters
- add retrieval evaluation dataset

Exit: known fixture incidents retrieve expected evidence.

## Milestone 5 — Investigation workflow
- persisted state machine
- bounded planner and specialist steps
- LLM provider adapter
- evidence-backed report
- alternative hypotheses and unknowns

Exit: known incident cases produce reports with valid evidence references.

## Milestone 6 — MCP and tools
- MCP server/client integration
- read-only GitHub and log tools
- tool gateway and audit
- timeout, output limits, permissions

Exit: tools cannot access resources outside user/workspace scope.

## Milestone 7 — Patch proposal and sandbox
- patch generation
- diff viewer
- explicit approval
- isolated test execution
- resource limits and execution records

Exit: no code runs outside sandbox; tests and security checks pass.

## Milestone 8 — Draft PR workflow
- approval token flow
- create branch and draft PR
- audit and rollback/revocation guidance

Exit: no write operation can occur without explicit approval.

## Milestone 9 — Evaluation and portfolio release
- benchmark dataset and evaluation runner
- tracing, cost, latency dashboards
- security tests
- architecture docs and demo video
- measured case study

Exit: reviewers can reproduce a known investigation and inspect the evidence.
