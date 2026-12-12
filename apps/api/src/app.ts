import cors from "cors";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import type { AppConfig } from "@tracepilot/config";
import type {
  ApiErrorResponse,
  DependencyCheck,
  HealthResponse,
} from "@tracepilot/contracts";
import {
  InMemoryIdentityStore,
  InMemoryIncidentStore,
  InMemoryLogStore,
  InMemoryPatchSandboxStore,
  InMemoryPullRequestStore,
  InMemoryRepositoryStore,
  InMemoryWorkflowStore,
  type IdentityStore,
  type IncidentStore,
  type LogStore,
  type PatchSandboxStore,
  type PullRequestStore,
  type RepositoryStore,
  type WorkflowStore,
} from "@tracepilot/database";
import {
  FixtureGitHubProviderClient,
  FixtureGitHubWriteClient,
  type GitHubProviderClient,
  type GitHubWriteClient,
} from "@tracepilot/github";
import {
  DeterministicLlmAdapter,
  type LlmProviderAdapter,
} from "@tracepilot/llm";
import {
  REQUEST_ID_HEADER,
  resolveRequestId,
  type Logger,
} from "@tracepilot/observability";
import {
  DisabledSandboxRunner,
  type SandboxRunner,
} from "@tracepilot/sandbox-runner";
import { HttpError } from "./errors.js";
import { createAuthRouter } from "./routes/auth.js";
import { createConnectionsRouter } from "./routes/connections.js";
import { createIncidentsRouter } from "./routes/incidents.js";
import { createLogSourcesRouter } from "./routes/log-sources.js";
import {
  createPatchProposalsRouter,
  createSandboxExecutionsRouter,
} from "./routes/patch-proposals.js";
import { createRepositoriesRouter } from "./routes/repositories.js";
import { createWorkflowRunsRouter } from "./routes/workflow-runs.js";
import { createWorkspacesRouter } from "./routes/workspaces.js";

export { HttpError };

export interface CreateAppOptions {
  config: AppConfig;
  logger: Logger;
  identityStore?: IdentityStore;
  logStore?: LogStore;
  repositoryStore?: RepositoryStore;
  incidentStore?: IncidentStore;
  workflowStore?: WorkflowStore;
  patchSandboxStore?: PatchSandboxStore;
  pullRequestStore?: PullRequestStore;
  githubClient?: GitHubProviderClient;
  githubWriteClient?: GitHubWriteClient;
  llmAdapter?: LlmProviderAdapter;
  sandboxRunner?: SandboxRunner;
  checkDatabase?: () => Promise<DependencyCheck>;
}

interface RequestWithContext extends Request {
  requestId?: string;
}

export function createApp(options: CreateAppOptions): Express {
  const { config, logger, checkDatabase } = options;
  const identityStore = options.identityStore ?? new InMemoryIdentityStore();
  const logStore = options.logStore ?? new InMemoryLogStore();
  const repositoryStore =
    options.repositoryStore ?? new InMemoryRepositoryStore();
  const incidentStore = options.incidentStore ?? new InMemoryIncidentStore();
  const workflowStore = options.workflowStore ?? new InMemoryWorkflowStore();
  const patchSandboxStore =
    options.patchSandboxStore ?? new InMemoryPatchSandboxStore();
  const pullRequestStore =
    options.pullRequestStore ?? new InMemoryPullRequestStore();
  const githubClient =
    options.githubClient ?? new FixtureGitHubProviderClient();
  const githubWriteClient =
    options.githubWriteClient ?? new FixtureGitHubWriteClient();
  const llmAdapter = options.llmAdapter ?? new DeterministicLlmAdapter();
  const sandboxRunner = options.sandboxRunner ?? new DisabledSandboxRunner();
  const secureCookies = config.NODE_ENV === "production";
  const app = express();

  app.disable("x-powered-by");

  app.use(
    cors({
      origin: config.WEB_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "3mb" }));

  app.use((req: RequestWithContext, res: Response, next: NextFunction) => {
    const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    req.requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const start = Date.now();
    res.on("finish", () => {
      logger.info(
        {
          requestId,
          method: req.method,
          path: req.originalUrl,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
        },
        "http_request",
      );
    });

    next();
  });

  app.get("/api/v1/health", async (req: RequestWithContext, res: Response) => {
    const requestId = req.requestId ?? resolveRequestId(undefined);
    const databaseCheck: DependencyCheck = checkDatabase
      ? await checkDatabase()
      : { status: "not_configured" };

    const isDegraded = databaseCheck.status === "down";

    const payload: HealthResponse = {
      status: isDegraded ? "degraded" : "ok",
      service: "tracepilot-api",
      version: "0.1.0",
      requestId,
      timestamp: new Date().toISOString(),
      dependencies: {
        database: databaseCheck,
      },
    };

    res.status(isDegraded ? 503 : 200).json(payload);
  });

  app.use(
    "/api/v1/auth",
    createAuthRouter({ store: identityStore, secureCookies }),
  );
  app.use("/api/v1/workspaces", createWorkspacesRouter(identityStore));
  app.use(
    "/api/v1/log-sources",
    createLogSourcesRouter({ identityStore, logStore }),
  );
  app.use(
    "/api/v1/connections",
    createConnectionsRouter({
      identityStore,
      repositoryStore,
      githubClient,
      encryptionSecret: config.SESSION_SECRET,
    }),
  );
  app.use(
    "/api/v1/repositories",
    createRepositoriesRouter({
      identityStore,
      repositoryStore,
      githubClient,
      encryptionSecret: config.SESSION_SECRET,
    }),
  );
  app.use(
    "/api/v1/incidents",
    createIncidentsRouter({
      identityStore,
      incidentStore,
      repositoryStore,
      logStore,
      workflowStore,
      llmAdapter,
    }),
  );
  app.use(
    "/api/v1/workflow-runs",
    createWorkflowRunsRouter({
      identityStore,
      workflowStore,
      incidentStore,
      repositoryStore,
      logStore,
      patchSandboxStore,
      githubClient,
      encryptionSecret: config.SESSION_SECRET,
      llmAdapter,
    }),
  );
  app.use(
    "/api/v1/patch-proposals",
    createPatchProposalsRouter({
      identityStore,
      patchSandboxStore,
      pullRequestStore,
      workflowStore,
      incidentStore,
      repositoryStore,
      logStore,
      githubClient,
      githubWriteClient,
      encryptionSecret: config.SESSION_SECRET,
      sandboxRunner,
      sandboxLimits: {
        maxCpu: config.SANDBOX_MAX_CPU,
        maxMemoryMb: config.SANDBOX_MAX_MEMORY_MB,
        timeoutSeconds: config.SANDBOX_TIMEOUT_SECONDS,
      },
    }),
  );
  app.use(
    "/api/v1/sandbox-executions",
    createSandboxExecutionsRouter({
      identityStore,
      patchSandboxStore,
    }),
  );

  app.use((req: RequestWithContext, res: Response) => {
    const requestId = req.requestId ?? resolveRequestId(undefined);
    const errorBody: ApiErrorResponse = {
      error: {
        code: "NOT_FOUND",
        message: `Route ${req.method} ${req.originalUrl} not found`,
        requestId,
      },
    };
    res.status(404).json(errorBody);
  });

  app.use(
    (
      err: unknown,
      req: RequestWithContext,
      res: Response,
      _next: NextFunction,
    ) => {
      const requestId = req.requestId ?? resolveRequestId(undefined);
      const statusCode = err instanceof HttpError ? err.statusCode : 500;
      const code = err instanceof HttpError ? err.code : "INTERNAL_ERROR";
      const message =
        err instanceof HttpError ? err.message : "An unexpected error occurred";

      logger.error(
        {
          requestId,
          statusCode,
          code,
          err: err instanceof Error ? { message: err.message } : undefined,
        },
        "http_error",
      );

      const errorBody: ApiErrorResponse = {
        error: {
          code,
          message,
          requestId,
        },
      };
      res.status(statusCode).json(errorBody);
    },
  );

  return app;
}
