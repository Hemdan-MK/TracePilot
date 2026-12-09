import { z } from "zod";

const DEV_SESSION_SECRET = "dev-session-secret-change-me-32chars";

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
};

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_ORIGIN: z.string().url().default("http://localhost:5173"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z
      .string()
      .url()
      .default("postgresql://tracepilot:tracepilot@localhost:5432/tracepilot"),
    REDIS_URL: z.string().url().default("redis://localhost:6379"),
    SESSION_SECRET: z.string().min(16).default(DEV_SESSION_SECRET),

    GITHUB_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    GITHUB_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    GITHUB_APP_ID: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    GITHUB_PRIVATE_KEY_SECRET_REFERENCE: z.preprocess(
      emptyToUndefined,
      z.string().min(1).optional(),
    ),

    LLM_PROVIDER: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    LLM_API_KEY: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    LLM_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    EMBEDDING_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).optional()),

    SANDBOX_RUNTIME: z.enum(["disabled", "docker"]).default("disabled"),
    SANDBOX_MAX_CPU: z.coerce.number().positive().max(16).default(1),
    SANDBOX_MAX_MEMORY_MB: z.coerce.number().int().min(128).max(16384).default(512),
    SANDBOX_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(600).default(60),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production" && data.SESSION_SECRET === DEV_SESSION_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SESSION_SECRET"],
        message: "SESSION_SECRET must be set to a non-default secret in production",
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
