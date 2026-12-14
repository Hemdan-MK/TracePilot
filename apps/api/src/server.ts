import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "@tracepilot/config";
import {
  checkDatabaseHealth,
  closeDatabasePool,
  createDatabasePool,
  PostgresIdentityStore,
  PostgresIncidentStore,
  PostgresLogStore,
  PostgresPatchSandboxStore,
  PostgresPullRequestStore,
  PostgresRepositoryStore,
  PostgresWorkflowStore,
  runMigrations,
} from "@tracepilot/database";
import {
  FixtureGitHubProviderClient,
  FixtureGitHubWriteClient,
  HttpGitHubProviderClient,
  HttpGitHubWriteClient,
} from "@tracepilot/github";
import {
  DeterministicLlmAdapter,
  GeminiLlmAdapter,
  OpenAiCompatibleLlmAdapter,
} from "@tracepilot/llm";
import {
  DisabledSandboxRunner,
  DockerSandboxRunner,
} from "@tracepilot/sandbox-runner";
import { createLogger } from "@tracepilot/observability";
import { createApp } from "./app.js";

const envPath = path.resolve(process.cwd(), "../../.env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
} else if (existsSync(".env") && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(".env");
}

const config = loadConfig();
const logger = createLogger({
  service: "tracepilot-api",
  level: config.LOG_LEVEL,
});

const pool = createDatabasePool(config.DATABASE_URL);
const identityStore = new PostgresIdentityStore(pool);
const logStore = new PostgresLogStore(pool);
const repositoryStore = new PostgresRepositoryStore(pool);
const incidentStore = new PostgresIncidentStore(pool);
const workflowStore = new PostgresWorkflowStore(pool);
const patchSandboxStore = new PostgresPatchSandboxStore(pool);
const pullRequestStore = new PostgresPullRequestStore(pool);
const useHttpGitHub =
  Boolean(config.GITHUB_CLIENT_ID) && Boolean(config.GITHUB_CLIENT_SECRET);
const githubWriteClient = useHttpGitHub
  ? new HttpGitHubWriteClient()
  : new FixtureGitHubWriteClient();
const sandboxRunner =
  config.SANDBOX_RUNTIME === "docker"
    ? new DockerSandboxRunner()
    : new DisabledSandboxRunner();
const llmAdapter = config.LLM_API_KEY
  ? config.LLM_PROVIDER === "openai"
    ? new OpenAiCompatibleLlmAdapter({
        apiKey: config.LLM_API_KEY,
        model: config.LLM_MODEL ?? "gpt-4o-mini",
      })
    : new GeminiLlmAdapter({
        apiKey: config.LLM_API_KEY,
        model: config.LLM_MODEL ?? "gemini-3.5-flash-lite",
      })
  : new DeterministicLlmAdapter();
const githubClient =
  config.GITHUB_CLIENT_ID && config.GITHUB_CLIENT_SECRET
    ? new HttpGitHubProviderClient({
        clientId: config.GITHUB_CLIENT_ID,
        clientSecret: config.GITHUB_CLIENT_SECRET,
      })
    : new FixtureGitHubProviderClient();

const app = createApp({
  config,
  logger,
  identityStore,
  logStore,
  repositoryStore,
  incidentStore,
  workflowStore,
  patchSandboxStore,
  pullRequestStore,
  githubClient,
  githubWriteClient,
  llmAdapter,
  sandboxRunner,
  checkDatabase: async () => {
    const health = await checkDatabaseHealth(pool);
    if (!health.ok) {
      return {
        status: "down",
        details: health.error ?? "Database unreachable",
      };
    }
    return {
      status: "ok",
      details: health.pgvectorEnabled
        ? "pgvector enabled"
        : "pgvector extension not detected",
    };
  },
});

async function start(): Promise<void> {
  try {
    const applied = await runMigrations(pool);
    if (applied.length > 0) {
      logger.info({ applied }, "database_migrations_applied");
    }
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? { message: error.message } : undefined },
      "database_migration_failed",
    );
    await closeDatabasePool(pool);
    process.exit(1);
  }

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, "api_listening");
  });

  async function shutdown(signal: string): Promise<void> {
    logger.info({ signal }, "api_shutting_down");
    server.close(async () => {
      await closeDatabasePool(pool);
      logger.info("api_shutdown_complete");
      process.exit(0);
    });
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void start();
