import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  FixtureGitHubProviderClient,
} from "../src/index.js";

describe("github package", () => {
  it("encrypts and decrypts provider tokens with AES-256-GCM", () => {
    const masterSecret = "super-secret-session-key-32-chars!!";
    const token = "gho_exampleTokenValue1234567890";

    const encrypted = encryptSecret(token, masterSecret);
    expect(encrypted).not.toContain(token);
    expect(encrypted.startsWith("enc:v1:")).toBe(true);

    const decrypted = decryptSecret(encrypted, masterSecret);
    expect(decrypted).toBe(token);

    expect(() => decryptSecret(encrypted, "wrong-secret")).toThrow();
  });

  it("provides deterministic fixture repository snapshots", async () => {
    const client = new FixtureGitHubProviderClient();
    const { accessToken, scopes } = await client.exchangeCodeForToken("code-1");
    expect(scopes).toContain("repo:read");

    const repos = await client.listRepositories(accessToken);
    expect(repos).toHaveLength(1);

    const snapshot = await client.fetchRepositorySnapshotAtCommit(
      accessToken,
      repos[0]!.fullName,
      "main",
    );
    expect(snapshot.commitSha).toMatch(/^[a-f0-9]{40}$/);
    expect(snapshot.files.some((f) => f.path === "src/payment.ts")).toBe(true);
  });
});
