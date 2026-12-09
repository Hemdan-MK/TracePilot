import { randomUUID } from "node:crypto";
import type {
  LogEvent,
  LogSeverity,
  LogSource,
  LogSourceStatus,
  LogSourceType,
  QueryLogEvents,
} from "@tracepilot/contracts";
import type { DatabasePool } from "./index.js";

export interface CreateLogEventRecord {
  occurredAt: string;
  severity: LogSeverity;
  service: string | null;
  environment: string | null;
  traceId: string | null;
  requestId: string | null;
  messageRedacted: string;
  sourceFile: string;
  sourceLine: number;
  metadata: Record<string, unknown>;
}

export interface LogStore {
  createLogSource(input: {
    workspaceId: string;
    name: string;
    sourceType: LogSourceType;
    configuration?: Record<string, unknown>;
  }): Promise<LogSource>;
  listLogSourcesForWorkspace(workspaceId: string): Promise<LogSource[]>;
  findLogSourceById(sourceId: string): Promise<LogSource | null>;
  insertLogEvents(input: {
    workspaceId: string;
    logSourceId: string;
    events: readonly CreateLogEventRecord[];
  }): Promise<LogEvent[]>;
  queryLogEvents(
    workspaceId: string,
    logSourceId: string,
    query: QueryLogEvents,
  ): Promise<LogEvent[]>;
}

export class PostgresLogStore implements LogStore {
  constructor(private readonly pool: DatabasePool) {}

  async createLogSource(input: {
    workspaceId: string;
    name: string;
    sourceType: LogSourceType;
    configuration?: Record<string, unknown>;
  }): Promise<LogSource> {
    const id = randomUUID();
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      name: string;
      source_type: LogSourceType;
      configuration_json: Record<string, unknown>;
      status: LogSourceStatus;
      created_at: Date;
    }>(
      `INSERT INTO log_sources (id, workspace_id, name, source_type, configuration_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING id, workspace_id, name, source_type, configuration_json, status, created_at`,
      [
        id,
        input.workspaceId,
        input.name.trim(),
        input.sourceType,
        JSON.stringify(input.configuration ?? {}),
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to create log source");
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      sourceType: row.source_type,
      configuration: row.configuration_json,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    };
  }

  async listLogSourcesForWorkspace(workspaceId: string): Promise<LogSource[]> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      name: string;
      source_type: LogSourceType;
      configuration_json: Record<string, unknown>;
      status: LogSourceStatus;
      created_at: Date;
    }>(
      `SELECT id, workspace_id, name, source_type, configuration_json, status, created_at
       FROM log_sources
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [workspaceId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      sourceType: row.source_type,
      configuration: row.configuration_json,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async findLogSourceById(sourceId: string): Promise<LogSource | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      name: string;
      source_type: LogSourceType;
      configuration_json: Record<string, unknown>;
      status: LogSourceStatus;
      created_at: Date;
    }>(
      `SELECT id, workspace_id, name, source_type, configuration_json, status, created_at
       FROM log_sources
       WHERE id = $1`,
      [sourceId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      sourceType: row.source_type,
      configuration: row.configuration_json,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    };
  }

  async insertLogEvents(input: {
    workspaceId: string;
    logSourceId: string;
    events: readonly CreateLogEventRecord[];
  }): Promise<LogEvent[]> {
    if (input.events.length === 0) {
      return [];
    }

    const client = await this.pool.connect();
    const inserted: LogEvent[] = [];
    try {
      await client.query("BEGIN");
      for (const evt of input.events) {
        const id = randomUUID();
        const result = await client.query<{
          id: string;
          workspace_id: string;
          log_source_id: string;
          occurred_at: Date;
          severity: LogSeverity;
          service: string | null;
          environment: string | null;
          trace_id: string | null;
          request_id: string | null;
          message_redacted: string;
          source_file: string;
          source_line: number;
          metadata_json: Record<string, unknown>;
        }>(
          `INSERT INTO log_events
             (id, workspace_id, log_source_id, occurred_at, severity, service, environment,
              trace_id, request_id, message_redacted, source_file, source_line, metadata_json)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
           RETURNING id, workspace_id, log_source_id, occurred_at, severity, service, environment,
                     trace_id, request_id, message_redacted, source_file, source_line, metadata_json`,
          [
            id,
            input.workspaceId,
            input.logSourceId,
            evt.occurredAt,
            evt.severity,
            evt.service,
            evt.environment,
            evt.traceId,
            evt.requestId,
            evt.messageRedacted,
            evt.sourceFile,
            evt.sourceLine,
            JSON.stringify(evt.metadata),
          ],
        );
        const row = result.rows[0];
        if (row) {
          inserted.push({
            id: row.id,
            workspaceId: row.workspace_id,
            logSourceId: row.log_source_id,
            occurredAt: row.occurred_at.toISOString(),
            severity: row.severity,
            service: row.service,
            environment: row.environment,
            traceId: row.trace_id,
            requestId: row.request_id,
            messageRedacted: row.message_redacted,
            sourceFile: row.source_file,
            sourceLine: row.source_line,
            metadata: row.metadata_json,
          });
        }
      }
      await client.query("COMMIT");
      return inserted;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async queryLogEvents(
    workspaceId: string,
    logSourceId: string,
    query: QueryLogEvents,
  ): Promise<LogEvent[]> {
    const conditions: string[] = [
      "workspace_id = $1",
      "log_source_id = $2",
    ];
    const params: unknown[] = [workspaceId, logSourceId];

    if (query.from) {
      params.push(query.from);
      conditions.push(`occurred_at >= $${params.length}`);
    }
    if (query.to) {
      params.push(query.to);
      conditions.push(`occurred_at <= $${params.length}`);
    }
    if (query.service) {
      params.push(query.service);
      conditions.push(`service = $${params.length}`);
    }
    if (query.severity) {
      params.push(query.severity);
      conditions.push(`severity = $${params.length}`);
    }
    if (query.traceId) {
      params.push(query.traceId);
      conditions.push(`trace_id = $${params.length}`);
    }
    if (query.requestId) {
      params.push(query.requestId);
      conditions.push(`request_id = $${params.length}`);
    }

    params.push(query.limit);
    const limitParam = `$${params.length}`;

    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      log_source_id: string;
      occurred_at: Date;
      severity: LogSeverity;
      service: string | null;
      environment: string | null;
      trace_id: string | null;
      request_id: string | null;
      message_redacted: string;
      source_file: string;
      source_line: number;
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT id, workspace_id, log_source_id, occurred_at, severity, service, environment,
              trace_id, request_id, message_redacted, source_file, source_line, metadata_json
       FROM log_events
       WHERE ${conditions.join(" AND ")}
       ORDER BY occurred_at ASC, source_line ASC
       LIMIT ${limitParam}`,
      params,
    );

    return result.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      logSourceId: row.log_source_id,
      occurredAt: row.occurred_at.toISOString(),
      severity: row.severity,
      service: row.service,
      environment: row.environment,
      traceId: row.trace_id,
      requestId: row.request_id,
      messageRedacted: row.message_redacted,
      sourceFile: row.source_file,
      sourceLine: row.source_line,
      metadata: row.metadata_json,
    }));
  }
}

export class InMemoryLogStore implements LogStore {
  private readonly sources = new Map<string, LogSource>();
  private readonly events: LogEvent[] = [];

  async createLogSource(input: {
    workspaceId: string;
    name: string;
    sourceType: LogSourceType;
    configuration?: Record<string, unknown>;
  }): Promise<LogSource> {
    const source: LogSource = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      name: input.name.trim(),
      sourceType: input.sourceType,
      configuration: input.configuration ?? {},
      status: "active",
      createdAt: new Date().toISOString(),
    };
    this.sources.set(source.id, source);
    return source;
  }

  async listLogSourcesForWorkspace(workspaceId: string): Promise<LogSource[]> {
    return Array.from(this.sources.values())
      .filter((s) => s.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findLogSourceById(sourceId: string): Promise<LogSource | null> {
    return this.sources.get(sourceId) ?? null;
  }

  async insertLogEvents(input: {
    workspaceId: string;
    logSourceId: string;
    events: readonly CreateLogEventRecord[];
  }): Promise<LogEvent[]> {
    const created: LogEvent[] = input.events.map((evt) => ({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      logSourceId: input.logSourceId,
      occurredAt: evt.occurredAt,
      severity: evt.severity,
      service: evt.service,
      environment: evt.environment,
      traceId: evt.traceId,
      requestId: evt.requestId,
      messageRedacted: evt.messageRedacted,
      sourceFile: evt.sourceFile,
      sourceLine: evt.sourceLine,
      metadata: evt.metadata,
    }));
    this.events.push(...created);
    return created;
  }

  async queryLogEvents(
    workspaceId: string,
    logSourceId: string,
    query: QueryLogEvents,
  ): Promise<LogEvent[]> {
    const fromMs = query.from ? new Date(query.from).getTime() : null;
    const toMs = query.to ? new Date(query.to).getTime() : null;

    return this.events
      .filter((evt) => {
        if (evt.workspaceId !== workspaceId || evt.logSourceId !== logSourceId) {
          return false;
        }
        const ts = new Date(evt.occurredAt).getTime();
        if (fromMs !== null && ts < fromMs) return false;
        if (toMs !== null && ts > toMs) return false;
        if (query.service && evt.service !== query.service) return false;
        if (query.severity && evt.severity !== query.severity) return false;
        if (query.traceId && evt.traceId !== query.traceId) return false;
        if (query.requestId && evt.requestId !== query.requestId) return false;
        return true;
      })
      .sort((a, b) => {
        const tsCmp = a.occurredAt.localeCompare(b.occurredAt);
        return tsCmp !== 0 ? tsCmp : a.sourceLine - b.sourceLine;
      })
      .slice(0, query.limit);
  }
}
