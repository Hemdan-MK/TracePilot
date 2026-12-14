import { z } from "zod";

export interface RemoteRepositoryInfo {
  providerRepositoryId: string;
  fullName: string;
  defaultBranch: string;
}

export interface RepositorySnapshotFile {
  path: string;
  content: string;
  sizeBytes: number;
}

export interface RepositorySnapshot {
  fullName: string;
  commitSha: string;
  files: RepositorySnapshotFile[];
}

export interface OAuthTokenResult {
  accessToken: string;
  scopes: string[];
  installationId: string | null;
}

export interface GitHubProviderClient {
  buildAuthorizeUrl(state: string): string;
  exchangeCodeForToken(code: string): Promise<OAuthTokenResult>;
  listRepositories(accessToken: string): Promise<RemoteRepositoryInfo[]>;
  fetchRepositorySnapshotAtCommit(
    accessToken: string,
    fullName: string,
    ref: string,
  ): Promise<RepositorySnapshot>;
}

export interface FixtureRepoSeed {
  providerRepositoryId: string;
  fullName: string;
  defaultBranch: string;
  commitSha: string;
  files: Array<{ path: string; content: string }>;
}

export class FixtureGitHubProviderClient implements GitHubProviderClient {
  private readonly repos: Map<string, FixtureRepoSeed>;

  constructor(seeds?: readonly FixtureRepoSeed[]) {
    this.repos = new Map();
    const defaults: FixtureRepoSeed[] = seeds
      ? [...seeds]
      : [
          {
            providerRepositoryId: "1001",
            fullName: "acme/checkout-service",
            defaultBranch: "main",
            commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
            files: [
              {
                path: ".gitignore",
                content: "dist/\ncoverage/\n*.local.log\n",
              },
              {
                path: "src/payment.ts",
                content: [
                  "export async function authorizePayment(orderId: string, amountCents: number): Promise<boolean> {",
                  "  if (amountCents <= 0) {",
                  "    throw new Error('Amount must be positive');",
                  "  }",
                  "  return orderId.length > 0;",
                  "}",
                ].join("\n"),
              },
              {
                path: "README.md",
                content:
                  "# Checkout Service\nHandles payment authorization and retries.\n",
              },
              {
                path: ".env",
                content: "STRIPE_SECRET_KEY=sk-live-do-not-index-123456\n",
              },
            ],
          },
        ];

    for (const seed of defaults) {
      this.repos.set(seed.fullName, seed);
    }
  }

  buildAuthorizeUrl(state: string): string {
    return `https://github.com/login/oauth/authorize?client_id=fixture-client&scope=repo:read&state=${encodeURIComponent(state)}`;
  }

  async exchangeCodeForToken(code: string): Promise<OAuthTokenResult> {
    if (!code.trim()) {
      throw new Error("Missing authorization code");
    }
    return {
      accessToken: `fixture-gh-token-${code}`,
      scopes: ["repo:read", "metadata:read"],
      installationId: "fixture-install-1",
    };
  }

  async listRepositories(_accessToken: string): Promise<RemoteRepositoryInfo[]> {
    return Array.from(this.repos.values()).map((r) => ({
      providerRepositoryId: r.providerRepositoryId,
      fullName: r.fullName,
      defaultBranch: r.defaultBranch,
    }));
  }

  async fetchRepositorySnapshotAtCommit(
    _accessToken: string,
    fullName: string,
    _ref: string,
  ): Promise<RepositorySnapshot> {
    const repo = this.repos.get(fullName);
    if (!repo) {
      throw new Error(`Repository ${fullName} not found in fixture provider`);
    }
    return {
      fullName: repo.fullName,
      commitSha: repo.commitSha,
      files: repo.files.map((f) => ({
        path: f.path,
        content: f.content,
        sizeBytes: Buffer.byteLength(f.content, "utf8"),
      })),
    };
  }
}

const githubTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  scope: z.string().optional(),
});

const githubRepoItemSchema = z.object({
  id: z.number(),
  full_name: z.string(),
  default_branch: z.string(),
});

const githubCommitSchema = z.object({
  sha: z.string().min(7),
});

const githubTreeResponseSchema = z.object({
  tree: z.array(
    z.object({
      path: z.string(),
      type: z.string(),
      size: z.number().optional(),
      sha: z.string(),
    }),
  ),
});

const githubBlobResponseSchema = z.object({
  content: z.string(),
  encoding: z.string(),
});

export class HttpGitHubProviderClient implements GitHubProviderClient {
  private readonly apiBase = "https://api.github.com";

  constructor(
    private readonly options: {
      clientId: string;
      clientSecret: string;
      redirectUri?: string;
    },
  ) {}

  buildAuthorizeUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.options.clientId,
      scope: "read:user repo",
      state,
    });
    if (this.options.redirectUri) {
      params.set("redirect_uri", this.options.redirectUri);
    }
    return `https://github.com/login/oauth/authorize?${params.toString()}`;
  }

  async exchangeCodeForToken(code: string): Promise<OAuthTokenResult> {
    const response = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: this.options.clientId,
        client_secret: this.options.clientSecret,
        code,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      throw new Error(`GitHub token exchange failed (${response.status})`);
    }
    const json: unknown = await response.json();
    const parsed = githubTokenResponseSchema.parse(json);
    return {
      accessToken: parsed.access_token,
      scopes: parsed.scope
        ? parsed.scope.split(/[,\s]+/).filter(Boolean)
        : [],
      installationId: null,
    };
  }

  async listRepositories(accessToken: string): Promise<RemoteRepositoryInfo[]> {
    const response = await fetch(`${this.apiBase}/user/repos?per_page=100`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": "TracePilot",
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      throw new Error(`GitHub list repositories failed (${response.status})`);
    }
    const json: unknown = await response.json();
    const parsed = z.array(githubRepoItemSchema).parse(json);
    return parsed.map((repo) => ({
      providerRepositoryId: String(repo.id),
      fullName: repo.full_name,
      defaultBranch: repo.default_branch,
    }));
  }

  async fetchRepositorySnapshotAtCommit(
    accessToken: string,
    fullName: string,
    ref: string,
  ): Promise<RepositorySnapshot> {
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "TracePilot",
    };

    const commitRes = await fetch(
      `${this.apiBase}/repos/${fullName}/commits/${encodeURIComponent(ref)}`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    if (!commitRes.ok) {
      throw new Error(`GitHub commit lookup failed (${commitRes.status})`);
    }
    const commit = githubCommitSchema.parse(await commitRes.json());

    const treeRes = await fetch(
      `${this.apiBase}/repos/${fullName}/git/trees/${commit.sha}?recursive=1`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    if (!treeRes.ok) {
      throw new Error(`GitHub tree lookup failed (${treeRes.status})`);
    }
    const tree = githubTreeResponseSchema.parse(await treeRes.json());

    const blobs = tree.tree
      .filter((entry) => entry.type === "blob")
      .slice(0, 200);

    const files: RepositorySnapshotFile[] = [];
    for (const entry of blobs) {
      const sizeBytes = entry.size ?? 0;
      if (sizeBytes > 256 * 1024) {
        files.push({ path: entry.path, content: "", sizeBytes });
        continue;
      }

      const blobRes = await fetch(
        `${this.apiBase}/repos/${fullName}/git/blobs/${entry.sha}`,
        { headers, signal: AbortSignal.timeout(15_000) },
      );
      if (!blobRes.ok) {
        continue;
      }
      const blob = githubBlobResponseSchema.parse(await blobRes.json());
      const content =
        blob.encoding === "base64"
          ? Buffer.from(blob.content, "base64").toString("utf8")
          : blob.content;

      files.push({
        path: entry.path,
        content,
        sizeBytes: sizeBytes || Buffer.byteLength(content, "utf8"),
      });
    }

    return {
      fullName,
      commitSha: commit.sha,
      files,
    };
  }
}

export function parseGitHubOwnerRepo(repoUrl: string): string {
  const trimmed = repoUrl.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  const match =
    /^(?:https?:\/\/github\.com\/)?([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)$/.exec(
      trimmed,
    );
  if (!match?.[1]) {
    throw new Error(
      "Invalid GitHub repository URL; expected https://github.com/owner/repo or owner/repo",
    );
  }
  return match[1];
}

export async function fetchPublicGitHubRepoSnapshot(
  repoUrl: string,
): Promise<{
  providerRepositoryId: string;
  fullName: string;
  defaultBranch: string;
  commitSha: string;
  files: RepositorySnapshotFile[];
}> {
  const fullName = parseGitHubOwnerRepo(repoUrl);
  const apiBase = "https://api.github.com";
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "TracePilot",
  };

  const repoRes = await fetch(`${apiBase}/repos/${fullName}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!repoRes.ok) {
    throw new Error(`GitHub repository lookup failed (${repoRes.status})`);
  }
  const repoMeta = githubRepoItemSchema.parse(await repoRes.json());

  const commitRes = await fetch(
    `${apiBase}/repos/${repoMeta.full_name}/commits/${encodeURIComponent(repoMeta.default_branch)}`,
    { headers, signal: AbortSignal.timeout(15_000) },
  );
  if (!commitRes.ok) {
    throw new Error(`GitHub commit lookup failed (${commitRes.status})`);
  }
  const commit = githubCommitSchema.parse(await commitRes.json());

  const treeRes = await fetch(
    `${apiBase}/repos/${repoMeta.full_name}/git/trees/${commit.sha}?recursive=1`,
    { headers, signal: AbortSignal.timeout(15_000) },
  );
  if (!treeRes.ok) {
    throw new Error(`GitHub tree lookup failed (${treeRes.status})`);
  }
  const tree = githubTreeResponseSchema.parse(await treeRes.json());

  const blobs = tree.tree.filter((entry) => entry.type === "blob").slice(0, 150);
  const files: RepositorySnapshotFile[] = [];

  for (const entry of blobs) {
    const sizeBytes = entry.size ?? 0;
    if (sizeBytes > 256 * 1024) {
      files.push({ path: entry.path, content: "", sizeBytes });
      continue;
    }
    const blobRes = await fetch(
      `${apiBase}/repos/${repoMeta.full_name}/git/blobs/${entry.sha}`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    if (!blobRes.ok) continue;
    const blob = githubBlobResponseSchema.parse(await blobRes.json());
    const content =
      blob.encoding === "base64"
        ? Buffer.from(blob.content, "base64").toString("utf8")
        : blob.content;

    files.push({
      path: entry.path,
      content,
      sizeBytes: sizeBytes || Buffer.byteLength(content, "utf8"),
    });
  }

  return {
    providerRepositoryId: String(repoMeta.id),
    fullName: repoMeta.full_name,
    defaultBranch: repoMeta.default_branch,
    commitSha: commit.sha,
    files,
  };
}
