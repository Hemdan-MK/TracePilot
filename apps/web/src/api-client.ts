import { z } from "zod";
import {
  apiErrorSchema,
  authUserSchema,
  healthResponseSchema,
  workspaceSchema,
  type AuthUser,
  type HealthResponse,
  type Workspace,
} from "@tracepilot/contracts";

const authResponseSchema = z.object({ user: authUserSchema });
const workspacesResponseSchema = z.object({
  workspaces: z.array(workspaceSchema),
});
const createWorkspaceResponseSchema = z.object({ workspace: workspaceSchema });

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
