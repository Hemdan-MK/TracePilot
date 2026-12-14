import { z } from "zod";
import {
  apiErrorSchema,
  auditEventSchema,
  authUserSchema,
  codeChunkSchema,
  healthResponseSchema,
  incidentSchema,
  investigationReportSchema,
  logEventSchema,
  logSourceSchema,
  patchProposalSchema,
  prApprovalTokenResponseSchema,
  pullRequestSchema,
  repositorySchema,
  sandboxExecutionSchema,
  workflowRunSchema,
  workflowStepSchema,
  workspaceSchema,
  type AuditEvent,
  type AuthUser,
  type CodeChunk,
  type HealthResponse,
  type Incident,
  type InvestigationReport,
  type LogEvent,
  type LogSource,
  type PatchProposal,
  type PrApprovalTokenResponse,
  type PullRequestRecord,
  type Repository,
  type SandboxExecution,
  type WorkflowRun,
  type WorkflowStep,
  type Workspace,
} from "@tracepilot/contracts";

const authResponseSchema = z.object({ user: authUserSchema });
const workspacesResponseSchema = z.object({
  workspaces: z.array(workspaceSchema),
});
const createWorkspaceResponseSchema = z.object({ workspace: workspaceSchema });
const logSourcesResponseSchema = z.object({
  logSources: z.array(logSourceSchema),
});
const createLogSourceResponseSchema = z.object({ logSource: logSourceSchema });
const repositoriesResponseSchema = z.object({
  repositories: z.array(repositorySchema),
});
const repositoryResponseSchema = z.object({ repository: repositorySchema });
const incidentsResponseSchema = z.object({
  incidents: z.array(incidentSchema),
});
const incidentResponseSchema = z.object({ incident: incidentSchema });
const investigationResponseSchema = z.object({
  run: workflowRunSchema,
  report: investigationReportSchema.nullable(),
});
const patchProposalResponseSchema = z.object({
  patch: patchProposalSchema,
  run: workflowRunSchema.nullable().optional(),
});
const sandboxExecutionResponseSchema = z.object({
  execution: sandboxExecutionSchema,
});
const pullRequestResponseSchema = z.object({
  pullRequest: pullRequestSchema,
});

async function requestJson<T>(
  url: string,
  init: RequestInit,
  schema: z.ZodType<T>,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  const response = await fetchFn(url, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  const data: unknown = await response.json();
  if (!response.ok) {
    const parsedError = apiErrorSchema.safeParse(data);
    if (parsedError.success) {
      throw new Error(parsedError.data.error.message);
    }
    throw new Error(`Request failed with status ${response.status}`);
  }
  return schema.parse(data);
}

export async function fetchApiHealth(
  baseUrl = "",
  fetchFn: typeof fetch = fetch,
): Promise<HealthResponse> {
  const response = await fetchFn(`${baseUrl}/api/v1/health`, {
    headers: {
      Accept: "application/json",
    },
  });

  const data: unknown = await response.json();
  return healthResponseSchema.parse(data);
}

export async function fetchCurrentUser(
  baseUrl = "",
  fetchFn: typeof fetch = fetch,
): Promise<AuthUser | null> {
  const response = await fetchFn(`${baseUrl}/api/v1/auth/me`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (response.status === 401) {
    return null;
  }
  const data: unknown = await response.json();
  if (!response.ok) {
    throw new Error(`Failed to fetch current user (${response.status})`);
  }
  return authResponseSchema.parse(data).user;
}

export async function registerUser(
  input: { email: string; displayName: string; password: string },
  baseUrl = "",
  fetchFn: typeof fetch = fetch,
): Promise<AuthUser> {
  const result = await requestJson(
    `${baseUrl}/api/v1/auth/register`,
    { method: "POST", body: JSON.stringify(input) },
    authResponseSchema,
    fetchFn,
  );
  return result.user;
}

export async function loginUser(
  input: { email: string; password: string },
  baseUrl = "",
  fetchFn: typeof fetch = fetch,
): Promise<AuthUser> {
  const result = await requestJson(
    `${baseUrl}/api/v1/auth/login`,
    { method: "POST", body: JSON.stringify(input) },
    authResponseSchema,
    fetchFn,
  );
  return result.user;
}

export async function logoutUser(
  baseUrl = "",
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await fetchFn(`${baseUrl}/api/v1/auth/logout`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
}

export async function fetchWorkspaces(
  baseUrl = "",
  fetchFn: typeof fetch = fetch,
): Promise<Workspace[]> {
  const result = await requestJson(
    `${baseUrl}/api/v1/workspaces`,
    { method: "GET" },
    workspacesResponseSchema,
    fetchFn,
  );
  return result.workspaces;
}

export async function createWorkspace(
  input: { name: string },
  baseUrl = "",
  fetchFn: typeof fetch = fetch,
): Promise<Workspace> {
  const result = await requestJson(
    `${baseUrl}/api/v1/workspaces`,
    { method: "POST", body: JSON.stringify(input) },
    createWorkspaceResponseSchema,
    fetchFn,
  );
  return result.workspace;
}

export async function connectFixtureGitHub(
  workspaceId: string,
  baseUrl = "",
): Promise<Repository[]> {
  const start = await requestJson(
    `${baseUrl}/api/v1/connections/github/start?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "GET" },
    z.object({ authorizeUrl: z.string(), state: z.string() }),
  );
  const cb = await requestJson(
    `${baseUrl}/api/v1/connections/github/callback?code=demo-code&state=${encodeURIComponent(start.state)}`,
    { method: "GET" },
    z.object({ repositories: z.array(repositorySchema) }),
  );
  return cb.repositories;
}

export async function fetchRepositories(
  workspaceId: string,
  baseUrl = "",
): Promise<Repository[]> {
  const res = await requestJson(
    `${baseUrl}/api/v1/repositories?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "GET" },
    repositoriesResponseSchema,
  );
  return res.repositories;
}

export async function selectAndIndexRepository(
  repositoryId: string,
  baseUrl = "",
): Promise<Repository> {
  await requestJson(
    `${baseUrl}/api/v1/repositories/${repositoryId}/select`,
    { method: "POST", body: JSON.stringify({ selected: true }) },
    repositoryResponseSchema,
  );
  const idx = await requestJson(
    `${baseUrl}/api/v1/repositories/${repositoryId}/index`,
    { method: "POST", body: JSON.stringify({}) },
    z.object({ repository: repositorySchema }),
  );
  return idx.repository;
}

export async function fetchLogSources(
  workspaceId: string,
  baseUrl = "",
): Promise<LogSource[]> {
  const res = await requestJson(
    `${baseUrl}/api/v1/log-sources?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "GET" },
    logSourcesResponseSchema,
  );
  return res.logSources;
}

export async function createAndUploadSyntheticLogs(
  input: {
    workspaceId: string;
    name: string;
    sourceFile: string;
    content: string;
  },
  baseUrl = "",
): Promise<LogSource> {
  const created = await requestJson(
    `${baseUrl}/api/v1/log-sources`,
    {
      method: "POST",
      body: JSON.stringify({
        workspaceId: input.workspaceId,
        name: input.name,
        sourceType: "synthetic_upload",
      }),
    },
    createLogSourceResponseSchema,
  );
  await requestJson(
    `${baseUrl}/api/v1/log-sources/${created.logSource.id}/uploads`,
    {
      method: "POST",
      body: JSON.stringify({
        sourceFile: input.sourceFile,
        content: input.content,
      }),
    },
    z.object({ ingestedCount: z.number() }),
  );
  return created.logSource;
}

export async function fetchIncidents(
  workspaceId: string,
  baseUrl = "",
): Promise<Incident[]> {
  const res = await requestJson(
    `${baseUrl}/api/v1/incidents?workspaceId=${encodeURIComponent(workspaceId)}`,
    { method: "GET" },
    incidentsResponseSchema,
  );
  return res.incidents;
}

export async function createIncidentAndInvestigate(
  input: {
    workspaceId: string;
    title: string;
    description: string;
    repositoryId: string;
    logSourceId: string;
    timeFrom: string;
    timeTo: string;
  },
  baseUrl = "",
): Promise<{
  incident: Incident;
  run: WorkflowRun;
  report: InvestigationReport | null;
}> {
  const incRes = await requestJson(
    `${baseUrl}/api/v1/incidents`,
    { method: "POST", body: JSON.stringify(input) },
    incidentResponseSchema,
  );
  const invRes = await requestJson(
    `${baseUrl}/api/v1/incidents/${incRes.incident.id}/investigations`,
    { method: "POST", body: JSON.stringify({}) },
    investigationResponseSchema,
  );
  return {
    incident: incRes.incident,
    run: invRes.run,
    report: invRes.report
      ? {
          ...invRes.report,
          recommendations: invRes.report.recommendations.map((r) => ({
            ...r,
            suggestedTests: r.suggestedTests ?? [],
          })),
        }
      : null,
  };
}

export async function createPatchProposal(
  runId: string,
  baseUrl = "",
): Promise<{ patch: PatchProposal; run?: WorkflowRun | null | undefined }> {
  return requestJson(
    `${baseUrl}/api/v1/workflow-runs/${runId}/patch-proposals`,
    { method: "POST", body: JSON.stringify({}) },
    patchProposalResponseSchema,
  );
}

export async function approvePatchProposal(
  patchId: string,
  baseUrl = "",
): Promise<PatchProposal> {
  const res = await requestJson(
    `${baseUrl}/api/v1/patch-proposals/${patchId}/approve`,
    { method: "POST", body: JSON.stringify({}) },
    patchProposalResponseSchema,
  );
  return res.patch;
}

export async function runPatchSandboxTests(
  patchId: string,
  baseUrl = "",
): Promise<SandboxExecution> {
  const res = await requestJson(
    `${baseUrl}/api/v1/patch-proposals/${patchId}/test-runs`,
    { method: "POST", body: JSON.stringify({ testCommand: "npm test" }) },
    sandboxExecutionResponseSchema,
  );
  return res.execution;
}

export async function issuePrApprovalToken(
  patchId: string,
  baseUrl = "",
): Promise<PrApprovalTokenResponse> {
  return requestJson(
    `${baseUrl}/api/v1/patch-proposals/${patchId}/pr-approval-token`,
    { method: "POST", body: JSON.stringify({}) },
    prApprovalTokenResponseSchema,
  );
}

export async function createDraftPr(
  patchId: string,
  approvalToken: string,
  baseUrl = "",
): Promise<PullRequestRecord> {
  const res = await requestJson(
    `${baseUrl}/api/v1/patch-proposals/${patchId}/create-draft-pr`,
    { method: "POST", body: JSON.stringify({ approvalToken }) },
    pullRequestResponseSchema,
  );
  return res.pullRequest;
}

export async function rejectPatchProposal(
  patchId: string,
  baseUrl = "",
): Promise<PatchProposal> {
  const res = await requestJson(
    `${baseUrl}/api/v1/patch-proposals/${patchId}/reject`,
    { method: "POST", body: JSON.stringify({}) },
    patchProposalResponseSchema,
  );
  return res.patch;
}

export async function fetchWorkflowSteps(
  runId: string,
  baseUrl = "",
): Promise<WorkflowStep[]> {
  const res = await requestJson(
    `${baseUrl}/api/v1/workflow-runs/${runId}/steps`,
    { method: "GET" },
    z.object({ steps: z.array(workflowStepSchema) }),
  );
  return res.steps;
}

export async function fetchLogEvents(
  sourceId: string,
  baseUrl = "",
): Promise<LogEvent[]> {
  const res = await requestJson(
    `${baseUrl}/api/v1/log-sources/${sourceId}/events`,
    { method: "GET" },
    z.object({ events: z.array(logEventSchema) }),
  );
  return res.events;
}

export async function searchRepoChunks(
  repositoryId: string,
  q = "",
  baseUrl = "",
): Promise<CodeChunk[]> {
  const res = await requestJson(
    `${baseUrl}/api/v1/repositories/${repositoryId}/chunks?q=${encodeURIComponent(q)}`,
    { method: "GET" },
    z.object({ chunks: z.array(codeChunkSchema) }),
  );
  return res.chunks;
}

export async function fetchAuditEvents(
  workspaceId: string,
  baseUrl = "",
): Promise<AuditEvent[]> {
  const res = await requestJson(
    `${baseUrl}/api/v1/workspaces/${workspaceId}/audit-events`,
    { method: "GET" },
    z.object({ events: z.array(auditEventSchema) }),
  );
  return res.events;
}

export async function importGithubRepoByUrl(
  workspaceId: string,
  repoUrl: string,
  baseUrl = "",
): Promise<Repository> {
  const res = await requestJson(
    `${baseUrl}/api/v1/repositories/import-github-url`,
    { method: "POST", body: JSON.stringify({ workspaceId, repoUrl }) },
    z.object({ repository: repositorySchema }),
  );
  return res.repository;
}

export async function importLocalRepository(
  workspaceId: string,
  localPath: string,
  baseUrl = "",
): Promise<Repository> {
  const res = await requestJson(
    `${baseUrl}/api/v1/repositories/import-local`,
    { method: "POST", body: JSON.stringify({ workspaceId, localPath }) },
    z.object({ repository: repositorySchema }),
  );
  return res.repository;
}
