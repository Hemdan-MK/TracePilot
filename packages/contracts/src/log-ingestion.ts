import { z } from "zod";

export const logSourceTypeSchema = z.enum([
  "synthetic_upload",
  "uploaded_file",
]);
export type LogSourceType = z.infer<typeof logSourceTypeSchema>;

export const logSourceStatusSchema = z.enum(["active", "disabled"]);
export type LogSourceStatus = z.infer<typeof logSourceStatusSchema>;

export const logSeveritySchema = z.enum([
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
  "unknown",
]);
export type LogSeverity = z.infer<typeof logSeveritySchema>;

export const createLogSourceRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  sourceType: logSourceTypeSchema.default("synthetic_upload"),
  configuration: z.record(z.unknown()).default({}),
});
export type CreateLogSourceRequest = z.infer<
  typeof createLogSourceRequestSchema
>;

export const logSourceSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  name: z.string(),
  sourceType: logSourceTypeSchema,
  configuration: z.record(z.unknown()),
  status: logSourceStatusSchema,
  createdAt: z.string(),
});
export type LogSource = z.infer<typeof logSourceSchema>;

export const uploadLogsRequestSchema = z.object({
  sourceFile: z.string().trim().min(1).max(255),
  content: z.string().min(1),
  defaultService: z.string().trim().min(1).max(120).optional(),
  defaultEnvironment: z.string().trim().min(1).max(64).optional(),
  fallbackTimestamp: z.string().datetime().optional(),
});
export type UploadLogsRequest = z.infer<typeof uploadLogsRequestSchema>;

export const logEventSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  logSourceId: z.string().uuid(),
  occurredAt: z.string(),
  severity: logSeveritySchema,
  service: z.string().nullable(),
  environment: z.string().nullable(),
  traceId: z.string().nullable(),
  requestId: z.string().nullable(),
  messageRedacted: z.string(),
  sourceFile: z.string(),
  sourceLine: z.number().int().positive(),
  metadata: z.record(z.unknown()),
});
export type LogEvent = z.infer<typeof logEventSchema>;

export const uploadLogsResponseSchema = z.object({
  ingestedCount: z.number().int().nonnegative(),
  skippedEmptyLines: z.number().int().nonnegative(),
  redactedEventCount: z.number().int().nonnegative(),
  events: z.array(logEventSchema),
});
export type UploadLogsResponse = z.infer<typeof uploadLogsResponseSchema>;

export const queryLogEventsSchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  service: z.string().trim().min(1).max(120).optional(),
  severity: logSeveritySchema.optional(),
  traceId: z.string().trim().min(1).max(128).optional(),
  requestId: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type QueryLogEvents = z.infer<typeof queryLogEventsSchema>;
