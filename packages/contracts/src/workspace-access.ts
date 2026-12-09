import { z } from "zod";

export const workspaceRoleSchema = z.enum([
  "workspace_owner",
  "admin",
  "engineer",
  "viewer",
]);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const membershipStatusSchema = z.enum([
  "active",
  "invited",
  "revoked",
]);
export type MembershipStatus = z.infer<typeof membershipStatusSchema>;

export const registerRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  displayName: z.string().trim().min(1).max(120),
  password: z.string().min(8).max(128),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const createWorkspaceRequestSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
      message: "Slug must be lowercase alphanumeric with hyphens",
    })
    .min(2)
    .max(64)
    .optional(),
});
export type CreateWorkspaceRequest = z.infer<typeof createWorkspaceRequestSchema>;

export const workspaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  role: workspaceRoleSchema.optional(),
  createdAt: z.string(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const addWorkspaceMemberRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  role: workspaceRoleSchema,
  status: membershipStatusSchema.default("active"),
});
export type AddWorkspaceMemberRequest = z.infer<
  typeof addWorkspaceMemberRequestSchema
>;

export const updateWorkspaceMemberRequestSchema = z.object({
  role: workspaceRoleSchema.optional(),
  status: membershipStatusSchema.optional(),
});
export type UpdateWorkspaceMemberRequest = z.infer<
  typeof updateWorkspaceMemberRequestSchema
>;

export const workspaceMembershipSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  userId: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string(),
  role: workspaceRoleSchema,
  status: membershipStatusSchema,
  createdAt: z.string(),
});
export type WorkspaceMembership = z.infer<typeof workspaceMembershipSchema>;

export const auditEventSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid().nullable(),
  actorUserId: z.string().uuid(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string(),
  requestId: z.string(),
  metadata: z.record(z.unknown()),
  createdAt: z.string(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;
