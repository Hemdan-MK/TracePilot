import { describe, expect, it } from "vitest";
import {
  buildHardenedDockerArgs,
  DisabledSandboxRunner,
} from "../src/index.js";

describe("sandbox-runner", () => {
  it("never executes code when sandbox runtime is disabled", async () => {
    const runner = new DisabledSandboxRunner();
    const outcome = await runner.execute({
      patchId: "11111111-1111-4111-8111-111111111111",
      baseCommitSha: "a1b2c3d4",
      diffContent: "--- a/x\n+++ b/x",
      testCommand: "npm test",
      maxCpu: 1,
      maxMemoryMb: 512,
      timeoutSeconds: 60,
    });

    expect(outcome.status).toBe("disabled");
    expect(outcome.exitCode).toBeNull();
    expect(outcome.stderrRedacted).toContain("disabled");
  });

  it("constructs hardened non-root network-disabled Docker args", () => {
    const args = buildHardenedDockerArgs({
      image: "tracepilot-sandbox:node22",
      maxCpu: 1,
      maxMemoryMb: 512,
      testCommand: "npm test",
    });

    expect(args).toContain("--rm");
    expect(args).toContain("--network=none");
    expect(args).toContain("--read-only");
    expect(args).toContain("--cap-drop=ALL");
    expect(args).toContain("--security-opt=no-new-privileges");
    expect(args).toContain("1000:1000");
    expect(args).toContain("--cpus=1");
    expect(args).toContain("--memory=512m");
  });
});
