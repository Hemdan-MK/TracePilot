import { z } from "zod";

export const incidentStatusSchema = z.enum([
  "open",
  "investigating",
  "resolved",
  "closed",
]);
export type IncidentStatus = z.infer<typeof incidentStatusSchema>;

export const createIncidentRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(4000),
  repositoryId: z.string().uuid(),
  logSourceId: z.string().uuid(),
  timeFrom: z.string().datetime(),
  timeTo: z.string().datetime(),
});
export type CreateIncidentRequest = z.infer<
  typeof createIncidentRequestSchema
>;

export const incidentSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  title: z.string(),
  description: z.string(),
  repositoryId: z.string().uuid(),
  logSourceId: z.string().uuid(),
  timeFrom: z.string(),
  timeTo: z.string(),
  status: incidentStatusSchema,
  createdBy: z.string().uuid(),
  createdAt: z.string(),
});
export type Incident = z.infer<typeof incidentSchema>;

export const evidenceTypeSchema = z.enum([
  "log_event",
  "code_chunk",
  "documentation",
]);
export type EvidenceType = z.infer<typeof evidenceTypeSchema>;

export const evidenceItemSchema = z.object({
  id: z.string(),
  evidenceType: evidenceTypeSchema,
  sourceReference: z.string(),
  excerptRedacted: z.string(),
  repositoryCommitSha: z.string().nullable(),
  filePath: z.string().nullable(),
  startLine: z.number().int().positive().nullable(),
  endLine: z.number().int().positive().nullable(),
  logEventId: z.string().uuid().nullable(),
  metadata: z.record(z.unknown()),
});
export type EvidenceItem = z.infer<typeof evidenceItemSchema>;

export const evidenceBundleRequestSchema = z.object({
  question: z.string().trim().min(3).max(2000).optional(),
  traceId: z.string().trim().min(1).max(128).optional(),
  service: z.string().trim().min(1).max(120).optional(),
  maxLogEvents: z.coerce.number().int().min(1).max(100).default(25),
  maxCodeChunks: z.coerce.number().int().min(1).max(50).default(15),
});
export type EvidenceBundleRequest = z.infer<
  typeof evidenceBundleRequestSchema
>;

export const evidenceBundleSchema = z.object({
  incidentId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  repositoryId: z.string().uuid(),
  repositoryCommitSha: z.string().nullable(),
  logSourceId: z.string().uuid(),
  question: z.string(),
  items: z.array(evidenceItemSchema),
  warnings: z.array(z.string()),
  retrievalStats: z.object({
    logEventCount: z.number().int().nonnegative(),
    codeChunkCount: z.number().int().nonnegative(),
    documentationCount: z.number().int().nonnegative(),
  }),
});
export type EvidenceBundle = z.infer<typeof evidenceBundleSchema>;
