# TracePilot

TracePilot is an AI-assisted software engineering platform that connects to source repositories and operational logs to investigate incidents, produce provenance-backed reports, propose minimal patches, validate tests in an isolated sandbox, and open draft pull requests only after explicit human approval.

## Architecture

- **Web Dashboard (`apps/web`):** React + Vite + TypeScript UI for workspace management, repository indexing, synthetic log upload, evidence-linked investigation reports, patch diff review, and approval-gated draft PR creation.
- **API (`apps/api`):** Express API (`/api/v1`) with `HttpOnly` session auth, server-side RBAC, request ID propagation, structured logging, and audit events.
- **Worker (`apps/worker`):** Standalone background runtime with DB health heartbeats and graceful shutdown.
- **Sandbox Runner (`apps/sandbox-runner`):** Isolated execution boundary (`DisabledSandboxRunner` by default when `SANDBOX_RUNTIME=disabled`; hardened `DockerSandboxRunner` with `--network=none`, `--read-only`, `--cap-drop=ALL`, non-root user, and empty environment).
- **Packages (`packages/`):**
  - `config` — Zod runtime environment validation
  - `contracts` — Shared Zod schemas and TypeScript contracts
  - `observability` — Pino structured logger with secret redaction & request IDs
  - `database` — PostgreSQL migrations (`001`–`008`), `Postgres*Store` & `InMemory*Store` implementations
  - `log-ingestion` — Deterministic JSONL/text parser, line references, pre-persistence redaction
  - `github` — AES-256-GCM token encryption, `FixtureGitHubProviderClient` & `HttpGitHubProviderClient`
  - `repository-index` — Static-only indexer with `.gitignore`, binary/generated/secret exclusions, and commit SHA provenance
  - `evidence-retrieval` — Combined log + code/doc retriever with stable evidence IDs
  - `llm` — `DeterministicLlmAdapter` & `OpenAiCompatibleLlmAdapter` with untrusted-data delimiters
  - `agent-workflows` — Deterministic workflow state machine, bounded steps, and fabricated-evidence rejection
  - `mcp` — `ToolGateway` & `TracePilotMcpServer` with state-based allowlisting, approval-token gating, and audit logs
  - `evaluation` — Versioned benchmark runner for retrieval recall, citation validity, and security block rates

## Quickstart

```bash
# 1. Start PostgreSQL (pgvector) and Redis
docker compose up -d

# 2. Install dependencies and build
npm install
npm run build

# 3. Run lint, typecheck, and all tests
npm run lint
npm run typecheck
npm test

# 4. Run the full stack (API + Worker + Web UI)
npm run dev

# 5. Run Playwright browser E2E tests
npm run test:e2e

# 6. Run the evaluation benchmark
npx tsx scripts/run-eval.ts
```

## Security & Incident Response

See [docs/INCIDENT_RESPONSE.md](docs/INCIDENT_RESPONSE.md) for credential rotation, GitHub revocation, write-tool disabling, and data deletion procedures.
