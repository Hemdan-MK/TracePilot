# TracePilot — Product Requirements

## 1. Product modules

- Identity and workspace management
- GitHub connection and repository selection
- Repository indexing
- Log and incident ingestion
- Agent orchestration
- MCP integration
- Evidence and report generation
- Patch/test proposal
- Isolated execution
- Human approval and GitHub PR creation
- Evaluation and observability

## 2. User roles

- `workspace_owner`: manages workspace, connections, and members.
- `admin`: manages repository connections and workspace settings.
- `engineer`: starts investigations and reviews proposed changes.
- `viewer`: reads reports but cannot execute tools or approve changes.

Authorization must be enforced server-side for every repository, incident, run, and action.

## 3. Functional requirements

### GitHub connection
- Connect through an OAuth App or GitHub App using least privilege.
- Store tokens encrypted using a managed key strategy.
- Support disconnect and token revocation.
- Restrict repository access to explicitly selected installations/repositories.
- Record connection health and permission scope.
- Do not expose tokens to the browser or LLM.

### Repository indexing
- Fetch default branch and selected branch metadata.
- Index supported text source files and documentation.
- Exclude binaries, generated files, dependency directories, secrets, and oversized files.
- Respect `.gitignore` plus an application exclusion policy.
- Store commit SHA and file version with each indexed item.
- Re-index incrementally when practical.
- Never execute repository code during indexing.

### Log ingestion
- Accept uploaded logs and synthetic log datasets in the MVP.
- Normalize timestamps, severity, service, environment, request/trace ID, and message where parsable.
- Preserve original line references.
- Redact configured secret patterns before persistence and model submission.
- Support filters by time range, service, severity, and correlation ID.
- Clearly mark missing or inferred fields.

### Incident investigation
The user provides an incident question and selects a repository, log source, and time window.

The workflow:
1. Validate user access to the selected repository and log source.
2. Retrieve relevant log events.
3. Retrieve relevant source files and documentation.
4. Build a structured evidence bundle.
5. Generate an investigation plan.
6. Run bounded specialist steps (log analysis, code navigation, hypothesis comparison).
7. Produce a report with evidence references, alternative hypotheses, and unknowns.
8. Suggest next diagnostic steps.
9. Optionally propose a patch and regression tests.

### Proposed report format
- Incident summary
- User-reported symptoms
- Time window and affected service
- Observed evidence (log line IDs, timestamps, trace IDs)
- Relevant code references (repository, commit SHA, file path, line range)
- Leading hypothesis
- Alternative hypotheses
- Confidence rationale (not a fabricated numeric certainty)
- Missing evidence
- Recommended remediation
- Suggested regression tests

### Code changes
- Generate a patch proposal, not a direct production change.
- Show diff to user.
- Run tests in an isolated environment with resource and network restrictions.
- Require explicit approval before branch creation or PR creation.
- Never merge automatically in MVP.
- Keep a full audit trail.

### Agent behavior
- Use explicit workflow states and bounded steps.
- Use deterministic tools for retrieval and parsing.
- Use the LLM for synthesis, planning, and bounded code assistance.
- Every factual claim in the report should link to evidence where possible.
- Distinguish facts, hypotheses, and recommendations.
- If evidence is insufficient, state what is missing.

## 4. Non-functional requirements

- Repository credentials never reach prompts or model outputs.
- No arbitrary command execution on the API host.
- Sandbox must be isolated from application secrets and production networks.
- All external inputs are validated.
- Apply request, tool, and workflow timeouts.
- Make workflow steps resumable where feasible.
- Log model/tool activity with trace IDs and redaction.
- Support deletion of repository index and uploaded logs.
- Protect against prompt injection in source files, README files, issues, and logs.

## 5. MVP acceptance criteria

- A user can connect and select an authorized repository.
- Indexing records the exact commit SHA.
- A user can upload a synthetic log dataset and start an investigation.
- The report links claims to actual log records or source references.
- The report clearly labels hypotheses and missing evidence.
- The agent cannot access unselected repositories.
- The agent cannot run arbitrary commands outside the sandbox.
- A proposed patch is visible as a diff.
- Tests run in an isolated environment.
- PR creation requires explicit human approval.
