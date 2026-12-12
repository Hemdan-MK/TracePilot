import { z } from "zod";

export const dependencyCheckSchema = z.object({
  status: z.enum(["ok", "down", "not_configured"]),
  details: z.string().optional(),
});

export type DependencyCheck = z.infer<typeof dependencyCheckSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string(),
  version: z.string(),
  requestId: z.string(),
  timestamp: z.string(),
  dependencies: z
    .object({
      database: dependencyCheckSchema.optional(),
      redis: dependencyCheckSchema.optional(),
    })
    .optional(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
  }),
});

export type ApiErrorResponse = z.infer<typeof apiErrorSchema>;

export * from "./workspace-access.js";
export * from "./log-ingestion.js";
export * from "./repository-ingestion.js";
export * from "./evidence-retrieval.js";
export * from "./investigation-workflow.js";
export * from "./mcp.js";
export * from "./patch-sandbox.js";
export * from "./draft-pr.js";
