import { spawn } from "node:child_process";

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

const processes = [
  spawn(npxCmd, ["tsx", "e2e/api-server.ts"], {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, USE_LIVE_LLM: "true" },
  }),
  spawn(npmCmd, ["run", "dev:web"], { stdio: "inherit", shell: true }),
];

function shutdown(signal) {
  for (const child of processes) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
