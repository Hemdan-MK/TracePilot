import { z } from "zod";
import { workflowStateSchema } from "./investigation-workflow.js";

export const mcpToolNameSchema = z.enum([
  "github.get_repository_metadata",
  "github.list_branches",
  "github.get_file_at_commit",
  "github.search_code",
  "logs.search_events",
  "github.create_branch",
  "github.create_draft_pull_request",
]);
export type McpToolName = z.infer<typeof mcpToolNameSchema>;

export const mcpToolErrorCodeSchema = z.enum([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "TOOL_NOT_ALLOWED_IN_STATE",
  "VALIDATION_ERROR",
  "APPROVAL_REQUIRED",
  "TIMEOUT",
  "NOT_FOUND",
  "INTERNAL_ERROR",
]);
export type McpToolErrorCode = z.infer<typeof mcpToolErrorCodeSchema>;

export const mcpToolCallRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  workflowRunId: z.string().uuid().optional(),
  workflowState: workflowStateSchema,
  toolName: mcpToolNameSchema,
  input: z.record(z.unknown()),
  approvalToken: z.string().min(1).optional(),
});
export type McpToolCallRequest = z.infer<typeof mcpToolCallRequestSchema>;

export const mcpToolResultSchema = z.object({
  ok: z.boolean(),
  toolName: mcpToolNameSchema,
  truncated: z.boolean(),
  data: z.unknown().optional(),
  error: z
    .object({
      code: mcpToolErrorCodeSchema,
      message: z.string(),
    })
    .optional(),
});
export type McpToolResult = z.infer<typeof mcpToolResultSchema>;
