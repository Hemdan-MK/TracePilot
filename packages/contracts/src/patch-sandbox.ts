import { z } from "zod";

export const patchProposalStatusSchema = z.enum([
  "proposed",
  "approved",
  "rejected",
]);
export type PatchProposalStatus = z.infer<typeof patchProposalStatusSchema>;

export const patchProposalSchema = z.object({
  id: z.string().uuid(),
  workflowRunId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  baseCommitSha: z.string(),
  diffContent: z.string(),
  diffSummary: z.string(),
  targetFiles: z.array(z.string()),
  status: patchProposalStatusSchema,
  createdAt: z.string(),
  approvedBy: z.string().uuid().nullable(),
  approvedAt: z.string().nullable(),
  rejectedBy: z.string().uuid().nullable(),
  rejectedAt: z.string().nullable(),
});
export type PatchProposal = z.infer<typeof patchProposalSchema>;

export const createPatchProposalRequestSchema = z.object({
  instructions: z.string().trim().max(1000).optional(),
});
export type CreatePatchProposalRequest = z.infer<
  typeof createPatchProposalRequestSchema
>;

export const sandboxExecutionStatusSchema = z.enum([
  "queued",
  "running",
  "passed",
  "failed",
  "infra_error",
  "disabled",
]);
export type SandboxExecutionStatus = z.infer<
  typeof sandboxExecutionStatusSchema
>;

export const sandboxExecutionSchema = z.object({
  id: z.string().uuid(),
  patchProposalId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  environmentImage: z.string(),
  status: sandboxExecutionStatusSchema,
  exitCode: z.number().int().nullable(),
  resourceUsage: z.record(z.unknown()),
  stdoutRedacted: z.string(),
  stderrRedacted: z.string(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
});
export type SandboxExecution = z.infer<typeof sandboxExecutionSchema>;

export const runSandboxTestsRequestSchema = z.object({
  testCommand: z.string().trim().min(1).max(200).default("npm test"),
});
export type RunSandboxTestsRequest = z.infer<
  typeof runSandboxTestsRequestSchema
>;
