import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:5174",
    headless: true,
  },
  webServer: [
    {
      command: "npx tsx e2e/api-server.ts",
      port: 4100,
      env: {
        PORT: "4100",
        WEB_ORIGIN: "http://localhost:5174",
      },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: "npm run dev --workspace=@tracepilot/web -- --port 5174",
      port: 5174,
      env: {
        VITE_API_TARGET: "http://localhost:4100",
      },
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
