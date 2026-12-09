# TracePilot — Project Brief

## One-line description

TracePilot is an AI-assisted software engineering platform that connects to source repositories and operational evidence to help developers investigate incidents, understand code, propose fixes, generate tests, and prepare human-reviewed pull requests.

## Target users

- Software engineers
- Backend and platform engineers
- SRE / DevOps engineers
- Engineering team leads

## Core value proposition

Reduce the time required to move from an engineering issue to an evidence-backed investigation and a safely validated proposed change.

## Portfolio signals

- Repository ingestion and code-aware retrieval
- Agent orchestration and tool calling
- MCP server/client integration
- Log parsing and incident correlation
- Safe sandbox execution
- Test generation and validation
- GitHub integration and pull request workflows
- Human approval and auditability
- AI evaluation and observability

## MVP boundary

Start with a controlled demo environment:
1. Connect one GitHub repository using least-privilege OAuth/app permissions.
2. Index repository metadata and selected source files.
3. Ingest uploaded or synthetic application logs.
4. Run an incident investigation workflow.
5. Return an evidence-backed report with file paths, log references, and confidence/uncertainty.
6. Suggest a patch and regression tests.
7. Run tests only in an isolated sandbox.
8. Create a branch or draft pull request only after explicit approval.

## Non-goals

- Fully autonomous production remediation
- Unrestricted shell or cloud access
- Automatic merging
- Executing arbitrary repository code on the API server
- Claiming a root cause without evidence
- Replacing incident command or human engineering judgment
