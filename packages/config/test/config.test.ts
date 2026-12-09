import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/index.js";

describe("loadConfig", () => {
  it("loads valid default configuration for local development", () => {
    const config = loadConfig({});
    expect(config.NODE_ENV).toBe("development");
    expect(config.PORT).toBe(4000);
    expect(config.WEB_ORIGIN).toBe("http://localhost:5173");
    expect(config.SANDBOX_RUNTIME).toBe("disabled");
  });

  it("parses explicit valid environment overrides", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "4100",
      LOG_LEVEL: "silent",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      SESSION_SECRET: "a-very-strong-test-secret-value",
    });

    expect(config.NODE_ENV).toBe("test");
    expect(config.PORT).toBe(4100);
    expect(config.LOG_LEVEL).toBe("silent");
  });

  it("rejects invalid port numbers and malformed URLs", () => {
    expect(() =>
      loadConfig({
        PORT: "99999",
      }),
    ).toThrow(/Invalid environment configuration/);

    expect(() =>
      loadConfig({
        DATABASE_URL: "not-a-url",
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it("rejects default session secret in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
      }),
    ).toThrow(/SESSION_SECRET/);
  });
});
