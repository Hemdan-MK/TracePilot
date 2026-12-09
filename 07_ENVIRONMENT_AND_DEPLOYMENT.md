# TracePilot — Environment and Deployment

## Local development

Use Docker Compose for PostgreSQL/pgvector, Redis, and local dependencies. Run API, worker, and web app as separate processes. Run the sandbox runner with a separate Docker security profile or a dedicated isolated environment.

## Environment variables

```dotenv
NODE_ENV=development
PORT=4000
WEB_ORIGIN=http://localhost:5173
DATABASE_URL=
REDIS_URL=
SESSION_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_APP_ID=
GITHUB_PRIVATE_KEY_SECRET_REFERENCE=
LLM_PROVIDER=
LLM_API_KEY=
LLM_MODEL=
EMBEDDING_MODEL=
OBJECT_STORAGE_BUCKET=
OBJECT_STORAGE_ACCESS_KEY=
OBJECT_STORAGE_SECRET_KEY=
SANDBOX_RUNTIME=
SANDBOX_MAX_CPU=
SANDBOX_MAX_MEMORY_MB=
SANDBOX_TIMEOUT_SECONDS=
OTEL_EXPORTER_OTLP_ENDPOINT=
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
```

Use only the credential mechanism required by the selected GitHub integration. Do not put private keys directly in committed environment files.

## Deployment progression

1. Local development with synthetic repository and log fixtures.
2. CI for lint, typecheck, unit and integration tests.
3. Staging with a dedicated test GitHub App/organization.
4. Sandbox isolation verification.
5. Security review of OAuth scopes, secrets, network rules, and tool gateway.
6. Production-like deployment only after the sandbox and approval model are verified.

## Operational monitoring

- indexing queue depth and failure rate
- GitHub API rate-limit status
- workflow duration and stuck runs
- LLM latency, cost, and errors
- retrieval and evaluation metrics
- sandbox resource usage and failures
- draft PR creation failures
- audit events for sensitive operations

## Incident response

Document how to revoke GitHub access, disable write tools, stop sandbox execution, pause queues, rotate credentials, and delete indexed repository/log data.
