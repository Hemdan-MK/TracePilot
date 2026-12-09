# TracePilot — Technical Architecture

## 1. Architectural approach

Start with a modular TypeScript backend, a separate worker, and a dedicated sandbox execution boundary. Do not run untrusted repository code inside the API or worker process.

```mermaid
flowchart TB
  User[Engineer] --> Web[React Dashboard]
  Web --> API[Express API]
  API --> Auth[Identity and Access]
  API --> Repo[GitHub Connection and Indexing]
  API --> Incident[Incident and Log Module]
  API --> Orchestrator[Workflow Orchestrator]

  Repo --> GitHub[GitHub API]
  Repo --> Index[(PostgreSQL and pgvector)]
  Incident --> Logs[(Normalized Log Store)]
  Orchestrator --> Planner[Planning and State Machine]
  Planner --> Retrieval[Repository and Log Retrieval]
  Planner --> MCP[MCP Tool Adapters]
  MCP --> GitHub
  MCP --> Observability[Approved Log Sources]
  Planner --> LLM[LLM Provider Adapter]
  Planner --> Sandbox[Isolated Execution Service]
  Sandbox --> Tests[Test Runner]
  Orchestrator --> Runs[(Workflow State and Evidence)]
  API --> Telemetry[Tracing and Audit]
```

## 2. Suggested repository layout

```text
tracepilot/
  apps/
    web/
    api/
    worker/
    sandbox-runner/       # isolated execution boundary; separate deployment
  packages/
    contracts/
    config/
    database/
    github/
    repository-index/
    log-ingestion/
    agent-workflows/
    mcp/
    llm/
    observability/
  docs/
  infra/
  scripts/
  docker-compose.yml
  AGENTS.md
  CLAUDE.md
```

The sandbox runner should have a separate security profile and no access to API secrets.

## 3. Workflow state machine

Suggested states:

`created → validating → gathering_evidence → planning → investigating → report_ready → patch_proposed → awaiting_approval → executing_tests → tests_completed → awaiting_pr_approval → pr_created`

Terminal/error states:
- `cancelled`
- `failed`
- `needs_input`
- `expired`

Persist state transitions and outputs. Enforce allowed transitions in application code.

## 4. Agent design

Prefer one orchestrator with bounded specialist steps over unconstrained autonomous agents.

Suggested steps:
- `log_analysis`: summarize patterns, time windows, error clusters, and correlations.
- `code_navigation`: retrieve relevant files and explain code paths with references.
- `hypothesis_builder`: compare possible causes against evidence.
- `test_planner`: propose regression tests.
- `patch_proposer`: generate a minimal diff after user requests it.

Specialists may be separate prompt configurations or workflow nodes; do not create separate autonomous agents unless they provide a measurable benefit.

## 5. Evidence-first architecture

Every retrieved item should have a stable evidence ID and provenance:
- log event ID, source file, line number, timestamp, trace ID
- repository ID, commit SHA, path, line range
- documentation ID and version

The final report references evidence IDs. The UI resolves those IDs into clickable evidence panels.

## 6. MCP architecture

Implement MCP adapters behind an internal tool gateway. Start with a limited server exposing:
- repository metadata and selected file retrieval
- pull request metadata and draft PR creation
- approved log search

The model sees only the tools needed for the current workflow. The MCP layer does not bypass application authorization. Every call passes through the same access policy and audit layer.

## 7. Sandbox design

- Separate container or microVM per execution where feasible.
- Non-root user.
- Read-only base filesystem; temporary workspace only.
- CPU, memory, disk, and wall-clock limits.
- Network disabled by default.
- No cloud credentials, GitHub tokens, or application secrets.
- Explicit allowlist for any required package cache or network access.
- Destroy execution environment after completion.
- Capture stdout/stderr with size limits and redaction.

If a strong isolation boundary cannot be implemented, keep code execution disabled and provide patch review only.

## 8. Failure handling

- GitHub API rate limit: queue and respect reset guidance.
- Repository changed after indexing: warn and re-index before patch generation.
- LLM timeout: preserve workflow state and allow retry.
- Tool failure: record safe error and continue only if workflow policy permits.
- Sandbox failure: mark test result as infrastructure failure, not code failure.
- Missing evidence: ask for more input or report uncertainty.
