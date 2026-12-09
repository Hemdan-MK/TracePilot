import {
  healthResponseSchema,
  type HealthResponse,
} from "@tracepilot/contracts";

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
