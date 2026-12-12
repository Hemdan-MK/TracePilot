export interface CreateBranchInput {
  accessToken: string;
  fullName: string;
  branchName: string;
  baseCommitSha: string;
}

export interface CreateDraftPrInput {
  accessToken: string;
  fullName: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body: string;
}

export interface GitHubWriteClient {
  createBranch(
    input: CreateBranchInput,
  ): Promise<{ branchName: string; sha: string }>;
  createDraftPullRequest(
    input: CreateDraftPrInput,
  ): Promise<{ prNumber: number; url: string; draft: boolean }>;
}

export class FixtureGitHubWriteClient implements GitHubWriteClient {
  private nextPrNumber = 100;

  async createBranch(
    input: CreateBranchInput,
  ): Promise<{ branchName: string; sha: string }> {
    return {
      branchName: input.branchName,
      sha: input.baseCommitSha,
    };
  }

  async createDraftPullRequest(
    input: CreateDraftPrInput,
  ): Promise<{ prNumber: number; url: string; draft: boolean }> {
    this.nextPrNumber += 1;
    return {
      prNumber: this.nextPrNumber,
      url: `https://github.com/${input.fullName}/pull/${this.nextPrNumber}`,
      draft: true,
    };
  }
}

export class HttpGitHubWriteClient implements GitHubWriteClient {
  private readonly apiBase = "https://api.github.com";

  async createBranch(
    input: CreateBranchInput,
  ): Promise<{ branchName: string; sha: string }> {
    const res = await fetch(
      `${this.apiBase}/repos/${input.fullName}/git/refs`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${input.accessToken}`,
          "User-Agent": "TracePilot",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: `refs/heads/${input.branchName}`,
          sha: input.baseCommitSha,
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) {
      throw new Error(`GitHub create branch failed (${res.status})`);
    }
    return { branchName: input.branchName, sha: input.baseCommitSha };
  }

  async createDraftPullRequest(
    input: CreateDraftPrInput,
  ): Promise<{ prNumber: number; url: string; draft: boolean }> {
    const res = await fetch(`${this.apiBase}/repos/${input.fullName}/pulls`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${input.accessToken}`,
        "User-Agent": "TracePilot",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: input.title,
        head: input.headBranch,
        base: input.baseBranch,
        body: input.body,
        draft: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`GitHub create draft PR failed (${res.status})`);
    }
    const json = (await res.json()) as {
      number: number;
      html_url: string;
      draft: boolean;
    };
    return {
      prNumber: json.number,
      url: json.html_url,
      draft: Boolean(json.draft),
    };
  }
}
