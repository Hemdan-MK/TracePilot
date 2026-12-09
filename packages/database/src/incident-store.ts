import { randomUUID } from "node:crypto";
import type { Incident, IncidentStatus } from "@tracepilot/contracts";
import type { DatabasePool } from "./index.js";

export interface IncidentStore {
  createIncident(input: {
    workspaceId: string;
    title: string;
    description: string;
    repositoryId: string;
    logSourceId: string;
    timeFrom: string;
    timeTo: string;
    createdBy: string;
  }): Promise<Incident>;
  listIncidentsForWorkspace(workspaceId: string): Promise<Incident[]>;
  findIncidentById(incidentId: string): Promise<Incident | null>;
}

export class PostgresIncidentStore implements IncidentStore {
  constructor(private readonly pool: DatabasePool) {}

  async createIncident(input: {
    workspaceId: string;
    title: string;
    description: string;
    repositoryId: string;
    logSourceId: string;
    timeFrom: string;
    timeTo: string;
    createdBy: string;
  }): Promise<Incident> {
    const id = randomUUID();
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      title: string;
      description: string;
      repository_id: string;
      log_source_id: string;
      time_from: Date;
      time_to: Date;
      status: IncidentStatus;
      created_by: string;
      created_at: Date;
    }>(
      `INSERT INTO incidents
         (id, workspace_id, title, description, repository_id, log_source_id, time_from, time_to, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, workspace_id, title, description, repository_id, log_source_id,
                 time_from, time_to, status, created_by, created_at`,
      [
        id,
        input.workspaceId,
        input.title.trim(),
        input.description.trim(),
        input.repositoryId,
        input.logSourceId,
        input.timeFrom,
        input.timeTo,
        input.createdBy,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error("Failed to create incident");
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      description: row.description,
      repositoryId: row.repository_id,
      logSourceId: row.log_source_id,
      timeFrom: row.time_from.toISOString(),
      timeTo: row.time_to.toISOString(),
      status: row.status,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    };
  }

  async listIncidentsForWorkspace(workspaceId: string): Promise<Incident[]> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      title: string;
      description: string;
      repository_id: string;
      log_source_id: string;
      time_from: Date;
      time_to: Date;
      status: IncidentStatus;
      created_by: string;
      created_at: Date;
    }>(
      `SELECT id, workspace_id, title, description, repository_id, log_source_id,
              time_from, time_to, status, created_by, created_at
       FROM incidents WHERE workspace_id = $1 ORDER BY created_at DESC`,
      [workspaceId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      description: row.description,
      repositoryId: row.repository_id,
      logSourceId: row.log_source_id,
      timeFrom: row.time_from.toISOString(),
      timeTo: row.time_to.toISOString(),
      status: row.status,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async findIncidentById(incidentId: string): Promise<Incident | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      title: string;
      description: string;
      repository_id: string;
      log_source_id: string;
      time_from: Date;
      time_to: Date;
      status: IncidentStatus;
      created_by: string;
      created_at: Date;
    }>(
      `SELECT id, workspace_id, title, description, repository_id, log_source_id,
              time_from, time_to, status, created_by, created_at
       FROM incidents WHERE id = $1`,
      [incidentId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      description: row.description,
      repositoryId: row.repository_id,
      logSourceId: row.log_source_id,
      timeFrom: row.time_from.toISOString(),
      timeTo: row.time_to.toISOString(),
      status: row.status,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    };
  }
}

export class InMemoryIncidentStore implements IncidentStore {
  private readonly incidents = new Map<string, Incident>();

  async createIncident(input: {
    workspaceId: string;
    title: string;
    description: string;
    repositoryId: string;
    logSourceId: string;
    timeFrom: string;
    timeTo: string;
    createdBy: string;
  }): Promise<Incident> {
    const incident: Incident = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      title: input.title.trim(),
      description: input.description.trim(),
      repositoryId: input.repositoryId,
      logSourceId: input.logSourceId,
      timeFrom: input.timeFrom,
      timeTo: input.timeTo,
      status: "open",
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
    };
    this.incidents.set(incident.id, incident);
    return incident;
  }

  async listIncidentsForWorkspace(workspaceId: string): Promise<Incident[]> {
    return Array.from(this.incidents.values())
      .filter((i) => i.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findIncidentById(incidentId: string): Promise<Incident | null> {
    return this.incidents.get(incidentId) ?? null;
  }
}
