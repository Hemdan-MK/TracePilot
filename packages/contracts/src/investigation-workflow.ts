import { z } from "zod";
import { evidenceItemSchema } from "./evidence-retrieval.js";

export const workflowStateSchema = z.enum([
  "created",
  "validating",
  "gathering_evidence",
  "planning",
  "investigating",
  "report_ready",
  "patch_proposed",
  "awaiting_approval",
  "executing_tests",
  "tests_completed",
  "awaiting_pr_approval",
  "pr_created",
  "cancelled",
  "failed",
  "needs_input",
  "expired",
]);
export type WorkflowState = z.infer<typeof workflowStateSchema>;

export const workflowStepStateSchema = z.enum([
  "pending",
  "running",
  "completed",
  "failed",
  "skipped",
]);
export type WorkflowStepState = z.infer<typeof workflowStepStateSchema>;

export const specialistStepKeySchema = z.enum([
  "log_analysis",
  "code_navigation",
  "hypothesis_builder",
  "test_planner",
  "patch_proposer",
]);
export type SpecialistStepKey = z.infer<typeof specialistStepKeySchema>;

export const startInvestigationRequestSchema = z.object({
  question: z.string().trim().min(3).max(2000).optional(),
  traceId: z.string().trim().min(1).max(128).optional(),
  service: z.string().trim().min(1).max(120).optional(),
  branchRef: z.string().trim().min(1).max(128).optional(),
});
export type StartInvestigationRequest = z.infer<
  typeof startInvestigationRequestSchema
>;

export const workflowRunSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  incidentId: z.string().uuid(),
  initiatedBy: z.string().uuid(),
  workflowType: z.enum(["incident_investigation"]),
  state: workflowStateSchema,
  repositoryCommitSha: z.string().nullable(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
  errorCode: z.string().nullable(),
});
export type WorkflowRun = z.infer<typeof workflowRunSchema>;

export const workflowStepSchema = z.object({
  id: z.string().uuid(),
  workflowRunId: z.string().uuid(),
  stepKey: z.string(),
  state: workflowStepStateSchema,
  inputReference: z.string().nullable(),
  outputReference: z.string().nullable(),
  attemptCount: z.number().int().nonnegative(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
});
export type WorkflowStep = z.infer<typeof workflowStepSchema>;

export const observedFactSchema = z.object({
  claimType: z.literal("observed_fact"),
  statement: z.string().min(1),
  evidenceIds: z.array(z.string()).min(1),
});
export type ObservedFact = z.infer<typeof observedFactSchema>;

export const hypothesisItemSchema = z.object({
  claimType: z.literal("hypothesis"),
  title: z.string().min(1),
  description: z.string().min(1),
  isLeading: z.boolean(),
  supportingEvidenceIds: z.array(z.string()),
  contradictingEvidenceIds: z.array(z.string()),
  confidenceRationale: z.string().min(1),
});
export type HypothesisItem = z.infer<typeof hypothesisItemSchema>;

export const recommendationItemSchema = z.object({
  claimType: z.literal("recommendation"),
  action: z.string().min(1),
  rationale: z.string().min(1),
  suggestedTests: z.array(z.string()).default([]),
});
export type RecommendationItem = z.infer<typeof recommendationItemSchema>;

export const unknownItemSchema = z.object({
  claimType: z.literal("unknown"),
  description: z.string().min(1),
  nextDiagnosticStep: z.string().min(1),
});
export type UnknownItem = z.infer<typeof unknownItemSchema>;

export const investigationReportSchema = z.object({
  id: z.string().uuid(),
  workflowRunId: z.string().uuid(),
  summary: z.string(),
  observedFacts: z.array(observedFactSchema),
  hypotheses: z.array(hypothesisItemSchema),
  recommendations: z.array(recommendationItemSchema),
  unknowns: z.array(unknownItemSchema),
  evidenceItems: z.array(evidenceItemSchema),
  generatedAt: z.string(),
  reviewedBy: z.string().uuid().nullable(),
  reviewedAt: z.string().nullable(),
});
export type InvestigationReport = z.infer<typeof investigationReportSchema>;
