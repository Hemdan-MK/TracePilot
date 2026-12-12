import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:5173",
    headless: true,
  },
  webServer: [
    {
      command: "npx tsx e2e/api-server.ts",
      port: 4000,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: "npm run dev --workspace=@tracepilot/web",
      port: 5173,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
