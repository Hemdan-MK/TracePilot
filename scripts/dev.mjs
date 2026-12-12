import { spawn } from "node:child_process";

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

const processes = [
  spawn(npmCmd, ["run", "dev:api"], { stdio: "inherit", shell: true }),
  spawn(npmCmd, ["run", "dev:worker"], { stdio: "inherit", shell: true }),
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
