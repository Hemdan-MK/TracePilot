import { describe, expect, it, vi } from "vitest";
import { fetchApiHealth, fetchWorkspaces } from "../src/api-client.js";

describe("web api-client", () => {
  it("parses valid health response from API", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      json: async () => ({
        status: "ok",
        service: "tracepilot-api",
        version: "0.1.0",
        requestId: "req-web-1",
        timestamp: "2026-01-01T00:00:00.000Z",
        dependencies: {
          database: { status: "ok", details: "pgvector enabled" },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await fetchApiHealth("http://localhost:4000", mockFetch);
    expect(result.status).toBe("ok");
    expect(result.requestId).toBe("req-web-1");
  });

  it("rejects malformed API health payloads at runtime", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      json: async () => ({ unexpected: true }),
    }) as unknown as typeof fetch;

    await expect(
      fetchApiHealth("http://localhost:4000", mockFetch),
    ).rejects.toThrow();
  });

  it("validates workspaces list payload", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        workspaces: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Core",
            slug: "core",
            role: "workspace_owner",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const workspaces = await fetchWorkspaces("http://localhost:4000", mockFetch);
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]?.role).toBe("workspace_owner");
  });
});
