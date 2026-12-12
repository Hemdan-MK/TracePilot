import { spawn } from "node:child_process";
import type { SandboxExecutionStatus } from "@tracepilot/contracts";
import { redactLogMessage } from "@tracepilot/log-ingestion";

export const DEFAULT_SANDBOX_IMAGE = "tracepilot-sandbox:node22";
export const MAX_SANDBOX_OUTPUT_BYTES = 32 * 1024;

export interface SandboxExecutionRequest {
  patchId: string;
  baseCommitSha: string;
  diffContent: string;
  testCommand: string;
  maxCpu: number;
  maxMemoryMb: number;
  timeoutSeconds: number;
}

export interface SandboxExecutionOutcome {
  environmentImage: string;
  status: SandboxExecutionStatus;
  exitCode: number | null;
  resourceUsage: Record<string, unknown>;
  stdoutRedacted: string;
  stderrRedacted: string;
  completedAt: string;
}

export interface SandboxRunner {
  execute(request: SandboxExecutionRequest): Promise<SandboxExecutionOutcome>;
}

function boundAndRedactOutput(raw: string): string {
  const sliced =
    Buffer.byteLength(raw, "utf8") > MAX_SANDBOX_OUTPUT_BYTES
      ? `${raw.slice(0, MAX_SANDBOX_OUTPUT_BYTES)}\n[OUTPUT_TRUNCATED]`
      : raw;
  return redactLogMessage(sliced).redacted;
}

export class DisabledSandboxRunner implements SandboxRunner {
  async execute(
    _request: SandboxExecutionRequest,
  ): Promise<SandboxExecutionOutcome> {
    return {
      environmentImage: "disabled",
      status: "disabled",
      exitCode: null,
      resourceUsage: { isolated: false },
      stdoutRedacted: "",
      stderrRedacted:
        "Sandbox execution is disabled (SANDBOX_RUNTIME=disabled). Verify container isolation before enabling.",
      completedAt: new Date().toISOString(),
    };
  }
}

export function buildHardenedDockerArgs(options: {
  image: string;
  maxCpu: number;
  maxMemoryMb: number;
  testCommand: string;
}): string[] {
  return [
    "run",
    "--rm",
    "--network=none",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=64m",
    "--user",
    "1000:1000",
    `--cpus=${options.maxCpu}`,
    `--memory=${options.maxMemoryMb}m`,
    "--pids-limit=64",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    options.image,
    options.testCommand,
  ];
}

export class DockerSandboxRunner implements SandboxRunner {
  constructor(
    private readonly image: string = DEFAULT_SANDBOX_IMAGE,
  ) {}

  async execute(
    request: SandboxExecutionRequest,
  ): Promise<SandboxExecutionOutcome> {
    const startedAt = Date.now();
    const args = buildHardenedDockerArgs({
      image: this.image,
      maxCpu: request.maxCpu,
      maxMemoryMb: request.maxMemoryMb,
      testCommand: request.testCommand,
    });

    return new Promise((resolve) => {
      // Spawn with empty env so zero API/cloud/GitHub secrets are inherited
      const child = spawn("docker", args, {
        env: {},
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, request.timeoutSeconds * 1000);

      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < MAX_SANDBOX_OUTPUT_BYTES * 2) {
          stdout += chunk.toString("utf8");
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < MAX_SANDBOX_OUTPUT_BYTES * 2) {
          stderr += chunk.toString("utf8");
        }
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({
          environmentImage: this.image,
          status: "infra_error",
          exitCode: null,
          resourceUsage: {
            durationMs: Date.now() - startedAt,
            maxCpu: request.maxCpu,
            maxMemoryMb: request.maxMemoryMb,
          },
          stdoutRedacted: boundAndRedactOutput(stdout),
          stderrRedacted: boundAndRedactOutput(
            `Sandbox infrastructure error: ${err.message}`,
          ),
          completedAt: new Date().toISOString(),
        });
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        const status: SandboxExecutionStatus = timedOut
          ? "infra_error"
          : code === 0
            ? "passed"
            : "failed";
        resolve({
          environmentImage: this.image,
          status,
          exitCode: code,
          resourceUsage: {
            durationMs: Date.now() - startedAt,
            maxCpu: request.maxCpu,
            maxMemoryMb: request.maxMemoryMb,
            timedOut,
          },
          stdoutRedacted: boundAndRedactOutput(stdout),
          stderrRedacted: boundAndRedactOutput(
            timedOut
              ? `${stderr}\nSandbox execution timed out after ${request.timeoutSeconds}s`
              : stderr,
          ),
          completedAt: new Date().toISOString(),
        });
      });
    });
  }
}
