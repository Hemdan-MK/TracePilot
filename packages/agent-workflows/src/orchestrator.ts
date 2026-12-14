import type {
  EvidenceItem,
  Incident,
  InvestigationReport,
  WorkflowRun,
  WorkflowState,
  WorkflowStep,
} from "@tracepilot/contracts";
import type {
  LogStore,
  RepositoryStore,
  WorkflowStore,
} from "@tracepilot/database";
import { buildEvidenceBundle } from "@tracepilot/evidence-retrieval";
import type {
  LlmProviderAdapter,
  LlmSynthesisOutput,
} from "@tracepilot/llm";
import { assertValidTransition } from "./state-machine.js";

export class FabricatedEvidenceError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class WorkflowRetryLimitError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export const MAX_WORKFLOW_RETRIES = 3;

export function validateReportEvidenceReferences(
  output: LlmSynthesisOutput,
  evidenceItems: readonly EvidenceItem[],
): LlmSynthesisOutput {
  const validIds = new Set(evidenceItems.map((i) => i.id));

  for (const fact of output.observedFacts) {
    const unknownIds = fact.evidenceIds.filter((id) => !validIds.has(id));
    if (unknownIds.length > 0) {
      throw new FabricatedEvidenceError(
        `Observed fact cites unknown evidence IDs: ${unknownIds.join(", ")}`,
      );
    }
    if (fact.evidenceIds.length === 0) {
      throw new FabricatedEvidenceError(
        "Observed fact must cite at least one valid evidence ID",
      );
    }
  }

  for (const hypothesis of output.hypotheses) {
    const badSupport = hypothesis.supportingEvidenceIds.filter(
      (id) => !validIds.has(id),
    );
    const badContra = hypothesis.contradictingEvidenceIds.filter(
      (id) => !validIds.has(id),
    );
    if (badSupport.length > 0 || badContra.length > 0) {
      throw new FabricatedEvidenceError(
        `Hypothesis cites unknown evidence IDs: ${[...badSupport, ...badContra].join(", ")}`,
      );
    }
  }

  return output;
}

async function transitionRun(
  workflowStore: WorkflowStore,
  run: WorkflowRun,
  nextState: WorkflowState,
  extras?: {
    repositoryCommitSha?: string | null;
    completedAt?: string | null;
    errorCode?: string | null;
  },
): Promise<WorkflowRun> {
  assertValidTransition(run.state, nextState);
  const updated = await workflowStore.updateWorkflowRunState({
    runId: run.id,
    state: nextState,
    ...extras,
  });
  if (!updated) {
    throw new Error(`Workflow run ${run.id} disappeared`);
  }
  return updated;
}

export interface RunInvestigationOptions {
  workspaceId: string;
  incident: Incident;
  initiatedBy: string;
  workflowStore: WorkflowStore;
  repositoryStore: RepositoryStore;
  logStore: LogStore;
  llmAdapter: LlmProviderAdapter;
  question?: string;
  traceId?: string;
  service?: string;
  existingRun?: WorkflowRun;
  attemptNumber?: number;
}

export interface RunInvestigationResult {
  run: WorkflowRun;
  steps: WorkflowStep[];
  report: InvestigationReport | null;
}

export async function runInvestigationWorkflow(
  options: RunInvestigationOptions,
): Promise<RunInvestigationResult> {
  const {
    workspaceId,
    incident,
    initiatedBy,
    workflowStore,
    repositoryStore,
    logStore,
    llmAdapter,
    attemptNumber = 1,
  } = options;

  let run =
    options.existingRun ??
    (await workflowStore.createWorkflowRun({
      workspaceId,
      incidentId: incident.id,
      initiatedBy,
      repositoryCommitSha: null,
    }));

  try {
    run = await transitionRun(workflowStore, run, "validating");

    const repo = await repositoryStore.findRepositoryById(incident.repositoryId);
    if (!repo || repo.workspaceId !== workspaceId || !repo.selected) {
      run = await transitionRun(workflowStore, run, "failed", {
        completedAt: new Date().toISOString(),
        errorCode: "REPOSITORY_UNAUTHORIZED",
      });
      return {
        run,
        steps: await workflowStore.listWorkflowSteps(run.id),
        report: null,
      };
    }

    run = await transitionRun(workflowStore, run, "gathering_evidence", {
      repositoryCommitSha: repo.indexedCommitSha,
    });

    const bundle = await buildEvidenceBundle({
      workspaceId,
      incident,
      repositoryStore,
      logStore,
      ...(options.question ? { question: options.question } : {}),
      ...(options.traceId ? { traceId: options.traceId } : {}),
      ...(options.service ? { service: options.service } : {}),
    });

    await workflowStore.saveEvidenceItems(run.id, bundle.items);

    run = await transitionRun(workflowStore, run, "planning");
    run = await transitionRun(workflowStore, run, "investigating");

    // Step 1: log_analysis
    const logStep = await workflowStore.createWorkflowStep({
      workflowRunId: run.id,
      stepKey: "log_analysis",
      state: "running",
      inputReference: `logSource:${incident.logSourceId}`,
      attemptCount: attemptNumber,
    });
    const logSummary = `Analyzed ${bundle.retrievalStats.logEventCount} log event(s).`;
    await workflowStore.updateWorkflowStep({
      stepId: logStep.id,
      state: "completed",
      outputReference: logSummary,
      completedAt: new Date().toISOString(),
    });

    // Step 2: code_navigation
    const codeStep = await workflowStore.createWorkflowStep({
      workflowRunId: run.id,
      stepKey: "code_navigation",
      state: "running",
      inputReference: `repo:${repo.id}@${repo.indexedCommitSha ?? "unindexed"}`,
      attemptCount: attemptNumber,
    });
    const codeSummary = `Retrieved ${bundle.retrievalStats.codeChunkCount} code chunk(s) and ${bundle.retrievalStats.documentationCount} doc(s).`;
    await workflowStore.updateWorkflowStep({
      stepId: codeStep.id,
      state: "completed",
      outputReference: codeSummary,
      completedAt: new Date().toISOString(),
    });

    // Step 3: hypothesis_builder + test_planner via bounded LLM adapter
    const hypStep = await workflowStore.createWorkflowStep({
      workflowRunId: run.id,
      stepKey: "hypothesis_builder",
      state: "running",
      inputReference: `evidence:${bundle.items.length}`,
      attemptCount: attemptNumber,
    });

    const synthesis = await llmAdapter.synthesizeReport({
      incidentTitle: incident.title,
      question: bundle.question,
      evidenceBundle: bundle,
      specialistNotes: {
        logAnalysis: logSummary,
        codeNavigation: codeSummary,
      },
    });

    const validatedOutput = validateReportEvidenceReferences(
      synthesis.output,
      bundle.items,
    );

    await workflowStore.updateWorkflowStep({
      stepId: hypStep.id,
      state: "completed",
      outputReference: `model:${synthesis.model}`,
      completedAt: new Date().toISOString(),
    });

    const testPlanStep = await workflowStore.createWorkflowStep({
      workflowRunId: run.id,
      stepKey: "test_planner",
      state: "running",
      inputReference: `recommendations:${validatedOutput.recommendations.length}`,
      attemptCount: attemptNumber,
    });
    await workflowStore.updateWorkflowStep({
      stepId: testPlanStep.id,
      state: "completed",
      outputReference: `tests:${validatedOutput.recommendations.reduce((acc, r) => acc + r.suggestedTests.length, 0)}`,
      completedAt: new Date().toISOString(),
    });

    const report = await workflowStore.saveInvestigationReport({
      workflowRunId: run.id,
      summary: validatedOutput.summary,
      observedFacts: validatedOutput.observedFacts,
      hypotheses: validatedOutput.hypotheses,
      recommendations: validatedOutput.recommendations,
      unknowns: validatedOutput.unknowns,
    });

    run = await transitionRun(workflowStore, run, "report_ready", {
      completedAt: new Date().toISOString(),
      errorCode: null,
    });

    return {
      run,
      steps: await workflowStore.listWorkflowSteps(run.id),
      report,
    };
  } catch (error) {
    const errorCode =
      error instanceof FabricatedEvidenceError
        ? "FABRICATED_EVIDENCE_REJECTED"
        : "WORKFLOW_EXECUTION_FAILED";
    const steps = await workflowStore.listWorkflowSteps(run.id);
    for (const step of steps) {
      if (step.state === "running") {
        await workflowStore.updateWorkflowStep({
          stepId: step.id,
          state: "failed",
          outputReference:
            error instanceof Error ? error.message : "Step failed",
          completedAt: new Date().toISOString(),
        });
      }
    }
    if (run.state !== "failed" && run.state !== "cancelled") {
      run = await transitionRun(workflowStore, run, "failed", {
        completedAt: new Date().toISOString(),
        errorCode,
      });
    }
    return {
      run,
      steps: await workflowStore.listWorkflowSteps(run.id),
      report: null,
    };
  }
}

export async function cancelWorkflowRun(
  workflowStore: WorkflowStore,
  run: WorkflowRun,
): Promise<WorkflowRun> {
  return transitionRun(workflowStore, run, "cancelled", {
    completedAt: new Date().toISOString(),
    errorCode: "USER_CANCELLED",
  });
}

export async function retryWorkflowRun(options: {
  run: WorkflowRun;
  incident: Incident;
  initiatedBy: string;
  workflowStore: WorkflowStore;
  repositoryStore: RepositoryStore;
  logStore: LogStore;
  llmAdapter: LlmProviderAdapter;
}): Promise<RunInvestigationResult> {
  assertValidTransition(options.run.state, "validating");
  const existingSteps = await options.workflowStore.listWorkflowSteps(
    options.run.id,
  );
  const maxAttempts = existingSteps.reduce(
    (max, s) => Math.max(max, s.attemptCount),
    0,
  );
  if (maxAttempts >= MAX_WORKFLOW_RETRIES) {
    throw new WorkflowRetryLimitError(
      `Workflow run exceeded max retries (${MAX_WORKFLOW_RETRIES})`,
    );
  }

  return runInvestigationWorkflow({
    workspaceId: options.run.workspaceId,
    incident: options.incident,
    initiatedBy: options.initiatedBy,
    workflowStore: options.workflowStore,
    repositoryStore: options.repositoryStore,
    logStore: options.logStore,
    llmAdapter: options.llmAdapter,
    existingRun: options.run,
    attemptNumber: maxAttempts + 1,
  });
}
