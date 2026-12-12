import { z } from "zod";

export const pullRequestStatusSchema = z.enum(["draft", "open", "closed"]);
export type PullRequestStatus = z.infer<typeof pullRequestStatusSchema>;

export const prApprovalTokenResponseSchema = z.object({
  approvalToken: z.string().min(1),
  patchProposalId: z.string().uuid(),
  expiresAt: z.string(),
});
export type PrApprovalTokenResponse = z.infer<
  typeof prApprovalTokenResponseSchema
>;

export const createDraftPrRequestSchema = z.object({
  approvalToken: z.string().min(1),
  branchName: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._/-]{2,120}$/, "Invalid branch name")
    .optional(),
  title: z.string().trim().min(3).max(200).optional(),
  body: z.string().trim().min(1).max(8000).optional(),
});
export type CreateDraftPrRequest = z.infer<typeof createDraftPrRequestSchema>;

export const pullRequestSchema = z.object({
  id: z.string().uuid(),
  patchProposalId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  providerPrId: z.string(),
  branchName: z.string(),
  url: z.string().url(),
  status: pullRequestStatusSchema,
  createdBy: z.string().uuid(),
  createdAt: z.string(),
});
export type PullRequestRecord = z.infer<typeof pullRequestSchema>;
