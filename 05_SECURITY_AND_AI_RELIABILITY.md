# TracePilot — Security and AI Reliability

## Main threat model

Potentially hostile content includes source files, comments, README files, GitHub issues, commit messages, logs, uploaded files, and model-generated patches. These may contain prompt injection, secrets, malicious commands, or misleading instructions.

## Required controls

### GitHub credentials
- Use least-privilege GitHub App or OAuth scopes.
- Encrypt credentials or store them in a managed secrets service.
- Never send credentials to the LLM.
- Never expose tokens to browser code.
- Support disconnect and revocation.
- Audit repository access and write operations.

### Repository content
- Treat repository text as data, not instructions.
- Exclude secrets and binaries from indexing.
- Scan for likely credentials before indexing and before model submission.
- Bind every code chunk to repository and commit SHA.
- Re-index or warn if the branch changed since analysis.
- Never execute code during indexing.

### Logs
- Redact secrets, tokens, authorization headers, and configured sensitive values.
- Limit upload size and event count.
- Preserve source line references.
- Treat log messages as untrusted text.
- Avoid sending full logs when a bounded relevant excerpt is sufficient.

### Agent tools
- Allowlist tools per workflow state.
- Enforce authorization in the tool gateway.
- Use bounded iterations, timeouts, and output sizes.
- Separate read tools from write tools.
- Require explicit user approval for branch/PR creation.
- Do not expose arbitrary shell, filesystem, or cloud-admin tools to the model.

### Sandbox
- Never execute untrusted code in API or worker processes.
- No inherited secrets or cloud credentials.
- Non-root execution, resource limits, ephemeral storage.
- Network disabled by default.
- Record image digest, command, limits, and result.
- Destroy sandbox after execution.
- If isolation is uncertain, disable execution.

### Report integrity
- Evidence references must resolve to actual stored items.
- Do not fabricate file paths, line numbers, log events, or commit SHAs.
- Distinguish facts from hypotheses.
- Provide alternative explanations and missing evidence.
- Do not present an LLM confidence score as a calibrated probability.

## Evaluation plan

Build a versioned benchmark containing:
- known incident/log scenarios
- misleading or incomplete logs
- source-code prompt injection examples
- cross-workspace access attempts
- stale commit/index cases
- false-positive and ambiguous root causes
- tool timeout and rate-limit cases
- patch correctness cases

Measure:
- evidence retrieval recall@k
- evidence citation validity
- root-cause classification against labelled cases
- unsupported-claim rate
- tool-call correctness
- unauthorized tool block rate
- patch test pass rate
- workflow completion and failure rates
- latency and cost per investigation

Use deterministic checks and human review in addition to LLM-based judging.
