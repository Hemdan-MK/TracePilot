import { Pool } from "pg";

export type DatabasePool = Pool;

export interface DatabaseHealth {
  ok: boolean;
  pgvectorEnabled: boolean;
  error?: string;
}

export function createDatabasePool(connectionString: string): DatabasePool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function checkDatabaseHealth(
  pool: DatabasePool,
): Promise<DatabaseHealth> {
  try {
    await pool.query("SELECT 1");
    const extResult = await pool.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS exists",
    );
    const pgvectorEnabled = Boolean(extResult.rows[0]?.exists);
    return {
      ok: true,
      pgvectorEnabled,
    };
  } catch (error) {
    return {
      ok: false,
      pgvectorEnabled: false,
      error: error instanceof Error ? error.message : "Database check failed",
    };
  }
}

export async function closeDatabasePool(pool: DatabasePool): Promise<void> {
  await pool.end();
}

export { runMigrations } from "./migrations.js";
export {
  DuplicateResourceError,
  InMemoryIdentityStore,
  PostgresIdentityStore,
  type IdentityStore,
  type StoredSession,
  type StoredUser,
} from "./identity-store.js";
export {
  InMemoryLogStore,
  PostgresLogStore,
  type CreateLogEventRecord,
  type LogStore,
} from "./log-store.js";
export {
  InMemoryRepositoryStore,
  PostgresRepositoryStore,
  type PersistIndexChunkInput,
  type PersistIndexFileInput,
  type RepositoryStore,
  type StoredProviderConnection,
  type UpsertRepositoryInput,
} from "./repository-store.js";
export {
  InMemoryIncidentStore,
  PostgresIncidentStore,
  type IncidentStore,
} from "./incident-store.js";
export {
  InMemoryWorkflowStore,
  PostgresWorkflowStore,
  type WorkflowStore,
} from "./workflow-store.js";
export {
  InMemoryPatchSandboxStore,
  PostgresPatchSandboxStore,
  type PatchSandboxStore,
} from "./patch-sandbox-store.js";
export {
  InMemoryPullRequestStore,
  PostgresPullRequestStore,
  type IssuedApprovalToken,
  type PullRequestStore,
} from "./pull-request-store.js";
