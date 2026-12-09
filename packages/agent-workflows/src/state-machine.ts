import type { WorkflowState } from "@tracepilot/contracts";

export class InvalidWorkflowTransitionError extends Error {
  readonly from: WorkflowState;
  readonly to: WorkflowState;

  constructor(from: WorkflowState, to: WorkflowState) {
    super(`Invalid workflow transition from '${from}' to '${to}'`);
    this.from = from;
    this.to = to;
  }
}

const ALLOWED_TRANSITIONS: Record<WorkflowState, ReadonlySet<WorkflowState>> = {
  created: new Set(["validating", "cancelled", "failed"]),
  validating: new Set([
    "gathering_evidence",
    "needs_input",
    "cancelled",
    "failed",
  ]),
  gathering_evidence: new Set([
    "planning",
    "needs_input",
    "cancelled",
    "failed",
  ]),
  planning: new Set(["investigating", "cancelled", "failed"]),
  investigating: new Set([
    "report_ready",
    "needs_input",
    "cancelled",
    "failed",
  ]),
  report_ready: new Set([
    "patch_proposed",
    "cancelled",
    "failed",
    "expired",
  ]),
  patch_proposed: new Set([
    "awaiting_approval",
    "cancelled",
    "failed",
    "expired",
  ]),
  awaiting_approval: new Set([
    "executing_tests",
    "awaiting_pr_approval",
    "cancelled",
    "expired",
  ]),
  executing_tests: new Set(["tests_completed", "failed", "cancelled"]),
  tests_completed: new Set([
    "awaiting_pr_approval",
    "patch_proposed",
    "cancelled",
    "expired",
  ]),
  awaiting_pr_approval: new Set(["pr_created", "cancelled", "expired"]),
  pr_created: new Set([]),
  cancelled: new Set([]),
  failed: new Set(["validating"]),
  needs_input: new Set(["validating", "cancelled", "expired"]),
  expired: new Set([]),
};

export function canTransition(from: WorkflowState, to: WorkflowState): boolean {
  return ALLOWED_TRANSITIONS[from].has(to);
}

export function assertValidTransition(
  from: WorkflowState,
  to: WorkflowState,
): void {
  if (!canTransition(from, to)) {
    throw new InvalidWorkflowTransitionError(from, to);
  }
}
