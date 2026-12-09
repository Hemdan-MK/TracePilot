import { randomUUID } from "node:crypto";
import type {
  EvidenceItem,
  EvidenceType,
  HypothesisItem,
  InvestigationReport,
  ObservedFact,
  RecommendationItem,
  UnknownItem,
  WorkflowRun,
  WorkflowState,
  WorkflowStep,
  WorkflowStepState,
} from "@tracepilot/contracts";
import type { DatabasePool } from "./index.js";

export interface WorkflowStore {
  createWorkflowRun(input: {
    workspaceId: string;
    incidentId: string;
    initiatedBy: string;
    repositoryCommitSha: string | null;
  }): Promise<WorkflowRun>;
  findWorkflowRunById(runId: string): Promise<WorkflowRun | null>;
  updateWorkflowRunState(input: {
    runId: string;
    state: WorkflowState;
    repositoryCommitSha?: string | null;
    completedAt?: string | null;
    errorCode?: string | null;
  }): Promise<WorkflowRun | null>;

  createWorkflowStep(input: {
    workflowRunId: string;
    stepKey: string;
    state: WorkflowStepState;
    inputReference?: string | null;
    outputReference?: string | null;
    attemptCount?: number;
  }): Promise<WorkflowStep>;
  updateWorkflowStep(input: {
    stepId: string;
    state: WorkflowStepState;
    outputReference?: string | null;
    completedAt?: string | null;
  }): Promise<WorkflowStep | null>;
  listWorkflowSteps(workflowRunId: string): Promise<WorkflowStep[]>;

  saveEvidenceItems(
    workflowRunId: string,
    items: readonly EvidenceItem[],
  ): Promise<EvidenceItem[]>;
  listEvidenceItems(workflowRunId: string): Promise<EvidenceItem[]>;

  saveInvestigationReport(input: {
    workflowRunId: string;
    summary: string;
    observedFacts: ObservedFact[];
    hypotheses: HypothesisItem[];
    recommendations: RecommendationItem[];
    unknowns: UnknownItem[];
  }): Promise<InvestigationReport>;
  findInvestigationReport(
    workflowRunId: string,
  ): Promise<InvestigationReport | null>;
}

export class PostgresWorkflowStore implements WorkflowStore {
  constructor(private readonly pool: DatabasePool) {}

  async createWorkflowRun(input: {
    workspaceId: string;
    incidentId: string;
    initiatedBy: string;
    repositoryCommitSha: string | null;
  }): Promise<WorkflowRun> {
    const id = randomUUID();
    const res = await this.pool.query<{
      id: string;
      workspace_id: string;
      incident_id: string;
      initiated_by: string;
      workflow_type: "incident_investigation";
      state: WorkflowState;
      repository_commit_sha: string | null;
      started_at: Date;
      completed_at: Date | null;
      error_code: string | null;
    }>(
      `INSERT INTO workflow_runs
         (id, workspace_id, incident_id, initiated_by, workflow_type, state, repository_commit_sha)
       VALUES ($1, $2, $3, $4, 'incident_investigation', 'created', $5)
       RETURNING id, workspace_id, incident_id, initiated_by, workflow_type, state,
                 repository_commit_sha, started_at, completed_at, error_code`,
      [
        id,
        input.workspaceId,
        input.incidentId,
        input.initiatedBy,
        input.repositoryCommitSha,
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to create workflow run");
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      incidentId: row.incident_id,
      initiatedBy: row.initiated_by,
      workflowType: row.workflow_type,
      state: row.state,
      repositoryCommitSha: row.repository_commit_sha,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
      errorCode: row.error_code,
    };
  }

  async findWorkflowRunById(runId: string): Promise<WorkflowRun | null> {
    const res = await this.pool.query<{
      id: string;
      workspace_id: string;
      incident_id: string;
      initiated_by: string;
      workflow_type: "incident_investigation";
      state: WorkflowState;
      repository_commit_sha: string | null;
      started_at: Date;
      completed_at: Date | null;
      error_code: string | null;
    }>(
      `SELECT id, workspace_id, incident_id, initiated_by, workflow_type, state,
              repository_commit_sha, started_at, completed_at, error_code
       FROM workflow_runs WHERE id = $1`,
      [runId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      incidentId: row.incident_id,
      initiatedBy: row.initiated_by,
      workflowType: row.workflow_type,
      state: row.state,
      repositoryCommitSha: row.repository_commit_sha,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
      errorCode: row.error_code,
    };
  }

  async updateWorkflowRunState(input: {
    runId: string;
    state: WorkflowState;
    repositoryCommitSha?: string | null;
    completedAt?: string | null;
    errorCode?: string | null;
  }): Promise<WorkflowRun | null> {
    const res = await this.pool.query<{
      id: string;
      workspace_id: string;
      incident_id: string;
      initiated_by: string;
      workflow_type: "incident_investigation";
      state: WorkflowState;
      repository_commit_sha: string | null;
      started_at: Date;
      completed_at: Date | null;
      error_code: string | null;
    }>(
      `UPDATE workflow_runs
       SET state = $2,
           repository_commit_sha = COALESCE($3, repository_commit_sha),
           completed_at = $4,
           error_code = $5
       WHERE id = $1
       RETURNING id, workspace_id, incident_id, initiated_by, workflow_type, state,
                 repository_commit_sha, started_at, completed_at, error_code`,
      [
        input.runId,
        input.state,
        input.repositoryCommitSha ?? null,
        input.completedAt ?? null,
        input.errorCode ?? null,
      ],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      incidentId: row.incident_id,
      initiatedBy: row.initiated_by,
      workflowType: row.workflow_type,
      state: row.state,
      repositoryCommitSha: row.repository_commit_sha,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
      errorCode: row.error_code,
    };
  }

  async createWorkflowStep(input: {
    workflowRunId: string;
    stepKey: string;
    state: WorkflowStepState;
    inputReference?: string | null;
    outputReference?: string | null;
    attemptCount?: number;
  }): Promise<WorkflowStep> {
    const id = randomUUID();
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      step_key: string;
      state: WorkflowStepState;
      input_reference: string | null;
      output_reference: string | null;
      attempt_count: number;
      started_at: Date;
      completed_at: Date | null;
    }>(
      `INSERT INTO workflow_steps
         (id, workflow_run_id, step_key, state, input_reference, output_reference, attempt_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, workflow_run_id, step_key, state, input_reference, output_reference,
                 attempt_count, started_at, completed_at`,
      [
        id,
        input.workflowRunId,
        input.stepKey,
        input.state,
        input.inputReference ?? null,
        input.outputReference ?? null,
        input.attemptCount ?? 1,
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to create workflow step");
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      stepKey: row.step_key,
      state: row.state,
      inputReference: row.input_reference,
      outputReference: row.output_reference,
      attemptCount: row.attempt_count,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    };
  }

  async updateWorkflowStep(input: {
    stepId: string;
    state: WorkflowStepState;
    outputReference?: string | null;
    completedAt?: string | null;
  }): Promise<WorkflowStep | null> {
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      step_key: string;
      state: WorkflowStepState;
      input_reference: string | null;
      output_reference: string | null;
      attempt_count: number;
      started_at: Date;
      completed_at: Date | null;
    }>(
      `UPDATE workflow_steps
       SET state = $2,
           output_reference = COALESCE($3, output_reference),
           completed_at = $4
       WHERE id = $1
       RETURNING id, workflow_run_id, step_key, state, input_reference, output_reference,
                 attempt_count, started_at, completed_at`,
      [
        input.stepId,
        input.state,
        input.outputReference ?? null,
        input.completedAt ?? null,
      ],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      stepKey: row.step_key,
      state: row.state,
      inputReference: row.input_reference,
      outputReference: row.output_reference,
      attemptCount: row.attempt_count,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    };
  }

  async listWorkflowSteps(workflowRunId: string): Promise<WorkflowStep[]> {
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      step_key: string;
      state: WorkflowStepState;
      input_reference: string | null;
      output_reference: string | null;
      attempt_count: number;
      started_at: Date;
      completed_at: Date | null;
    }>(
      `SELECT id, workflow_run_id, step_key, state, input_reference, output_reference,
              attempt_count, started_at, completed_at
       FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY started_at ASC`,
      [workflowRunId],
    );
    return res.rows.map((row) => ({
      id: row.id,
      workflowRunId: row.workflow_run_id,
      stepKey: row.step_key,
      state: row.state,
      inputReference: row.input_reference,
      outputReference: row.output_reference,
      attemptCount: row.attempt_count,
      startedAt: row.started_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    }));
  }

  async saveEvidenceItems(
    workflowRunId: string,
    items: readonly EvidenceItem[],
  ): Promise<EvidenceItem[]> {
    const saved: EvidenceItem[] = [];
    for (const item of items) {
      const scopedId = `${workflowRunId}:${item.id}`;
      await this.pool.query(
        `INSERT INTO evidence_items
           (id, workflow_run_id, evidence_type, source_reference, excerpt_redacted,
            repository_commit_sha, file_path, start_line, end_line, log_event_id, metadata_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [
          scopedId,
          workflowRunId,
          item.evidenceType,
          item.sourceReference,
          item.excerptRedacted,
          item.repositoryCommitSha,
          item.filePath,
          item.startLine,
          item.endLine,
          item.logEventId,
          JSON.stringify(item.metadata),
        ],
      );
      saved.push(item);
    }
    return saved;
  }

  async listEvidenceItems(workflowRunId: string): Promise<EvidenceItem[]> {
    const res = await this.pool.query<{
      id: string;
      evidence_type: EvidenceType;
      source_reference: string;
      excerpt_redacted: string;
      repository_commit_sha: string | null;
      file_path: string | null;
      start_line: number | null;
      end_line: number | null;
      log_event_id: string | null;
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT id, evidence_type, source_reference, excerpt_redacted,
              repository_commit_sha, file_path, start_line, end_line, log_event_id, metadata_json
       FROM evidence_items WHERE workflow_run_id = $1`,
      [workflowRunId],
    );
    const prefix = `${workflowRunId}:`;
    return res.rows.map((row) => ({
      id: row.id.startsWith(prefix) ? row.id.slice(prefix.length) : row.id,
      evidenceType: row.evidence_type,
      sourceReference: row.source_reference,
      excerptRedacted: row.excerpt_redacted,
      repositoryCommitSha: row.repository_commit_sha,
      filePath: row.file_path,
      startLine: row.start_line,
      endLine: row.end_line,
      logEventId: row.log_event_id,
      metadata: row.metadata_json,
    }));
  }

  async saveInvestigationReport(input: {
    workflowRunId: string;
    summary: string;
    observedFacts: ObservedFact[];
    hypotheses: HypothesisItem[];
    recommendations: RecommendationItem[];
    unknowns: UnknownItem[];
  }): Promise<InvestigationReport> {
    const id = randomUUID();
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      summary: string;
      findings_json: ObservedFact[];
      hypotheses_json: HypothesisItem[];
      recommendations_json: RecommendationItem[];
      unknowns_json: UnknownItem[];
      generated_at: Date;
      reviewed_by: string | null;
      reviewed_at: Date | null;
    }>(
      `INSERT INTO investigation_reports
         (id, workflow_run_id, summary, findings_json, hypotheses_json, recommendations_json, unknowns_json)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb)
       ON CONFLICT (workflow_run_id)
       DO UPDATE SET
         summary = EXCLUDED.summary,
         findings_json = EXCLUDED.findings_json,
         hypotheses_json = EXCLUDED.hypotheses_json,
         recommendations_json = EXCLUDED.recommendations_json,
         unknowns_json = EXCLUDED.unknowns_json,
         generated_at = NOW()
       RETURNING id, workflow_run_id, summary, findings_json, hypotheses_json,
                 recommendations_json, unknowns_json, generated_at, reviewed_by, reviewed_at`,
      [
        id,
        input.workflowRunId,
        input.summary,
        JSON.stringify(input.observedFacts),
        JSON.stringify(input.hypotheses),
        JSON.stringify(input.recommendations),
        JSON.stringify(input.unknowns),
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to save investigation report");
    const evidenceItems = await this.listEvidenceItems(input.workflowRunId);
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      summary: row.summary,
      observedFacts: row.findings_json,
      hypotheses: row.hypotheses_json,
      recommendations: row.recommendations_json,
      unknowns: row.unknowns_json,
      evidenceItems,
      generatedAt: row.generated_at.toISOString(),
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
    };
  }

  async findInvestigationReport(
    workflowRunId: string,
  ): Promise<InvestigationReport | null> {
    const res = await this.pool.query<{
      id: string;
      workflow_run_id: string;
      summary: string;
      findings_json: ObservedFact[];
      hypotheses_json: HypothesisItem[];
      recommendations_json: RecommendationItem[];
      unknowns_json: UnknownItem[];
      generated_at: Date;
      reviewed_by: string | null;
      reviewed_at: Date | null;
    }>(
      `SELECT id, workflow_run_id, summary, findings_json, hypotheses_json,
              recommendations_json, unknowns_json, generated_at, reviewed_by, reviewed_at
       FROM investigation_reports WHERE workflow_run_id = $1`,
      [workflowRunId],
    );
    const row = res.rows[0];
    if (!row) return null;
    const evidenceItems = await this.listEvidenceItems(workflowRunId);
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      summary: row.summary,
      observedFacts: row.findings_json,
      hypotheses: row.hypotheses_json,
      recommendations: row.recommendations_json,
      unknowns: row.unknowns_json,
      evidenceItems,
      generatedAt: row.generated_at.toISOString(),
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
    };
  }
}

export class InMemoryWorkflowStore implements WorkflowStore {
  private readonly runs = new Map<string, WorkflowRun>();
  private readonly steps = new Map<string, WorkflowStep>();
  private readonly evidenceByRun = new Map<string, EvidenceItem[]>();
  private readonly reportsByRun = new Map<string, InvestigationReport>();

  async createWorkflowRun(input: {
    workspaceId: string;
    incidentId: string;
    initiatedBy: string;
    repositoryCommitSha: string | null;
  }): Promise<WorkflowRun> {
    const run: WorkflowRun = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      incidentId: input.incidentId,
      initiatedBy: input.initiatedBy,
      workflowType: "incident_investigation",
      state: "created",
      repositoryCommitSha: input.repositoryCommitSha,
      startedAt: new Date().toISOString(),
      completedAt: null,
      errorCode: null,
    };
    this.runs.set(run.id, run);
    return run;
  }

  async findWorkflowRunById(runId: string): Promise<WorkflowRun | null> {
    return this.runs.get(runId) ?? null;
  }

  async updateWorkflowRunState(input: {
    runId: string;
    state: WorkflowState;
    repositoryCommitSha?: string | null;
    completedAt?: string | null;
    errorCode?: string | null;
  }): Promise<WorkflowRun | null> {
    const existing = this.runs.get(input.runId);
    if (!existing) return null;
    const updated: WorkflowRun = {
      ...existing,
      state: input.state,
      repositoryCommitSha:
        input.repositoryCommitSha !== undefined
          ? input.repositoryCommitSha
          : existing.repositoryCommitSha,
      completedAt:
        input.completedAt !== undefined
          ? input.completedAt
          : existing.completedAt,
      errorCode:
        input.errorCode !== undefined ? input.errorCode : existing.errorCode,
    };
    this.runs.set(existing.id, updated);
    return updated;
  }

  async createWorkflowStep(input: {
    workflowRunId: string;
    stepKey: string;
    state: WorkflowStepState;
    inputReference?: string | null;
    outputReference?: string | null;
    attemptCount?: number;
  }): Promise<WorkflowStep> {
    const step: WorkflowStep = {
      id: randomUUID(),
      workflowRunId: input.workflowRunId,
      stepKey: input.stepKey,
      state: input.state,
      inputReference: input.inputReference ?? null,
      outputReference: input.outputReference ?? null,
      attemptCount: input.attemptCount ?? 1,
      startedAt: new Date().toISOString(),
      completedAt: null,
    };
    this.steps.set(step.id, step);
    return step;
  }

  async updateWorkflowStep(input: {
    stepId: string;
    state: WorkflowStepState;
    outputReference?: string | null;
    completedAt?: string | null;
  }): Promise<WorkflowStep | null> {
    const existing = this.steps.get(input.stepId);
    if (!existing) return null;
    const updated: WorkflowStep = {
      ...existing,
      state: input.state,
      outputReference:
        input.outputReference !== undefined
          ? input.outputReference
          : existing.outputReference,
      completedAt:
        input.completedAt !== undefined
          ? input.completedAt
          : existing.completedAt,
    };
    this.steps.set(existing.id, updated);
    return updated;
  }

  async listWorkflowSteps(workflowRunId: string): Promise<WorkflowStep[]> {
    return Array.from(this.steps.values())
      .filter((s) => s.workflowRunId === workflowRunId)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  async saveEvidenceItems(
    workflowRunId: string,
    items: readonly EvidenceItem[],
  ): Promise<EvidenceItem[]> {
    this.evidenceByRun.set(workflowRunId, [...items]);
    return [...items];
  }

  async listEvidenceItems(workflowRunId: string): Promise<EvidenceItem[]> {
    return this.evidenceByRun.get(workflowRunId) ?? [];
  }

  async saveInvestigationReport(input: {
    workflowRunId: string;
    summary: string;
    observedFacts: ObservedFact[];
    hypotheses: HypothesisItem[];
    recommendations: RecommendationItem[];
    unknowns: UnknownItem[];
  }): Promise<InvestigationReport> {
    const evidenceItems = await this.listEvidenceItems(input.workflowRunId);
    const report: InvestigationReport = {
      id: randomUUID(),
      workflowRunId: input.workflowRunId,
      summary: input.summary,
      observedFacts: input.observedFacts,
      hypotheses: input.hypotheses,
      recommendations: input.recommendations,
      unknowns: input.unknowns,
      evidenceItems,
      generatedAt: new Date().toISOString(),
      reviewedBy: null,
      reviewedAt: null,
    };
    this.reportsByRun.set(input.workflowRunId, report);
    return report;
  }

  async findInvestigationReport(
    workflowRunId: string,
  ): Promise<InvestigationReport | null> {
    return this.reportsByRun.get(workflowRunId) ?? null;
  }
}
