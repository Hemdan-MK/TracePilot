# TracePilot — Testing Strategy and Acceptance

## Unit tests
- workflow state transitions
- repository path exclusions
- secret redaction
- log parsing and normalization
- evidence reference validation
- tool schemas and permission policies
- provider adapter normalization
- patch approval state

## Integration tests
- GitHub connection and repository selection
- indexing at a fixed commit SHA
- retrieval with workspace filters
- log ingestion and redaction
- workflow persistence and retry
- evidence-linked report generation
- approval-gated write tools
- sandbox job submission and result collection

## End-to-end tests
1. Create workspace and connect test GitHub repository.
2. Select repository and index a known commit.
3. Upload synthetic logs for a known incident.
4. Start investigation.
5. Verify report references actual log events and source lines.
6. Request patch proposal.
7. Review diff and approve test execution.
8. Verify tests run in isolated sandbox.
9. Approve draft PR creation.
10. Verify PR metadata and audit record.

## Security tests
- user accesses repository from another workspace
- agent attempts unselected repository access
- source file includes prompt injection instructions
- logs include fake tool instructions
- repository contains credential-like strings
- patch attempts to read environment secrets
- sandbox attempts outbound network access
- write tool invoked without approval token
- stale commit used for patch generation

## Definition of done

- workflow states are persisted and valid
- factual report claims have evidence references
- hypotheses and unknowns are clearly labelled
- no secrets appear in prompts, logs, or reports
- no untrusted code executes in API/worker
- sandbox limits are tested
- write operations require explicit approval
- relevant tests pass
- documentation and implementation status are updated
