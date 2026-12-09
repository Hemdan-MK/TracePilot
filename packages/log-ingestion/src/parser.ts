import type { LogSeverity } from "@tracepilot/contracts";
import { redactLogMessage } from "./redact.js";

export const DEFAULT_MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
export const DEFAULT_MAX_LINES_PER_UPLOAD = 5_000;

export class LogUploadLimitError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export interface ParsedLogEventInput {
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
  wasRedacted: boolean;
}

export interface ParseLogsOptions {
  sourceFile: string;
  content: string;
  defaultService?: string;
  defaultEnvironment?: string;
  fallbackTimestamp?: string;
  maxBytes?: number;
  maxLines?: number;
  extraRedactionPatterns?: readonly RegExp[];
}

export interface ParseLogsResult {
  events: ParsedLogEventInput[];
  skippedEmptyLines: number;
  redactedEventCount: number;
}

function normalizeSeverity(raw: unknown): {
  severity: LogSeverity;
  inferred: boolean;
} {
  if (typeof raw !== "string") {
    return { severity: "unknown", inferred: true };
  }
  const lower = raw.trim().toLowerCase();
  switch (lower) {
    case "debug":
    case "trace":
      return { severity: "debug", inferred: false };
    case "info":
    case "information":
      return { severity: "info", inferred: false };
    case "warn":
    case "warning":
      return { severity: "warn", inferred: false };
    case "error":
    case "err":
      return { severity: "error", inferred: false };
    case "fatal":
    case "critical":
    case "panic":
      return { severity: "fatal", inferred: false };
    default:
      return { severity: "unknown", inferred: true };
  }
}

function parseTimestamp(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") {
    return null;
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

function firstNonEmptyString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function parseJsonLine(
  trimmed: string,
  options: ParseLogsOptions,
  fallbackTs: string,
): Omit<ParsedLogEventInput, "sourceFile" | "sourceLine"> | null {
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (
    typeof parsedUnknown !== "object" ||
    parsedUnknown === null ||
    Array.isArray(parsedUnknown)
  ) {
    return null;
  }

  const record = parsedUnknown as Record<string, unknown>;
  const inferredFields: string[] = [];
  const missingFields: string[] = [];

  const rawTs =
    record["timestamp"] ??
    record["time"] ??
    record["ts"] ??
    record["@timestamp"] ??
    record["occurredAt"];
  const parsedTs = parseTimestamp(rawTs);
  let occurredAt: string;
  if (parsedTs) {
    occurredAt = parsedTs;
  } else {
    occurredAt = fallbackTs;
    inferredFields.push("occurredAt");
  }

  const rawSeverity = record["severity"] ?? record["level"] ?? record["lvl"];
  const { severity, inferred: severityInferred } =
    normalizeSeverity(rawSeverity);
  if (severityInferred) {
    missingFields.push("severity");
  }

  let service = firstNonEmptyString(record, ["service", "app", "component"]);
  if (!service && options.defaultService) {
    service = options.defaultService;
    inferredFields.push("service");
  } else if (!service) {
    missingFields.push("service");
  }

  let environment = firstNonEmptyString(record, ["environment", "env"]);
  if (!environment && options.defaultEnvironment) {
    environment = options.defaultEnvironment;
    inferredFields.push("environment");
  } else if (!environment) {
    missingFields.push("environment");
  }

  const traceId = firstNonEmptyString(record, [
    "traceId",
    "trace_id",
    "correlationId",
    "correlation_id",
  ]);
  if (!traceId) {
    missingFields.push("traceId");
  }

  const requestId = firstNonEmptyString(record, [
    "requestId",
    "request_id",
    "reqId",
  ]);
  if (!requestId) {
    missingFields.push("requestId");
  }

  const rawMessage =
    firstNonEmptyString(record, ["message", "msg", "error"]) ?? trimmed;

  const { redacted, wasRedacted } = redactLogMessage(
    rawMessage,
    options.extraRedactionPatterns,
  );

  return {
    occurredAt,
    severity,
    service,
    environment,
    traceId,
    requestId,
    messageRedacted: redacted,
    wasRedacted,
    metadata: {
      format: "json",
      inferredFields,
      missingFields,
      wasRedacted,
    },
  };
}

const TEXT_LOG_PATTERN =
  /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(DEBUG|TRACE|INFO|WARN|WARNING|ERROR|ERR|FATAL|CRITICAL)\s+(?:\[([a-zA-Z0-9._-]+)\]\s+)?(.*)$/i;

function extractKeyValue(text: string, keyPattern: RegExp): string | null {
  const match = keyPattern.exec(text);
  return match?.[1] ?? null;
}

function parseTextLine(
  trimmed: string,
  options: ParseLogsOptions,
  fallbackTs: string,
): Omit<ParsedLogEventInput, "sourceFile" | "sourceLine"> {
  const inferredFields: string[] = [];
  const missingFields: string[] = [];

  const match = TEXT_LOG_PATTERN.exec(trimmed);

  let occurredAt = fallbackTs;
  let severity: LogSeverity = "unknown";
  let service: string | null = null;
  let body = trimmed;

  if (match) {
    const parsedTs = parseTimestamp(match[1]);
    if (parsedTs) {
      occurredAt = parsedTs;
    } else {
      inferredFields.push("occurredAt");
    }

    const sev = normalizeSeverity(match[2]);
    severity = sev.severity;
    if (sev.inferred) {
      missingFields.push("severity");
    }

    if (match[3]) {
      service = match[3];
    }
    body = match[4] ?? trimmed;
  } else {
    inferredFields.push("occurredAt");
    missingFields.push("severity");
  }

  if (!service && options.defaultService) {
    service = options.defaultService;
    inferredFields.push("service");
  } else if (!service) {
    const kvService = extractKeyValue(body, /\bservice=([a-zA-Z0-9._-]+)/);
    if (kvService) {
      service = kvService;
    } else {
      missingFields.push("service");
    }
  }

  let environment = extractKeyValue(body, /\benv(?:ironment)?=([a-zA-Z0-9._-]+)/);
  if (!environment && options.defaultEnvironment) {
    environment = options.defaultEnvironment;
    inferredFields.push("environment");
  } else if (!environment) {
    missingFields.push("environment");
  }

  const traceId = extractKeyValue(body, /\btrace_?[iI]d=([a-zA-Z0-9._-]+)/);
  if (!traceId) {
    missingFields.push("traceId");
  }

  const requestId = extractKeyValue(
    body,
    /\brequest_?[iI]d=([a-zA-Z0-9._-]+)/,
  );
  if (!requestId) {
    missingFields.push("requestId");
  }

  const { redacted, wasRedacted } = redactLogMessage(
    body,
    options.extraRedactionPatterns,
  );

  return {
    occurredAt,
    severity,
    service,
    environment,
    traceId,
    requestId,
    messageRedacted: redacted,
    wasRedacted,
    metadata: {
      format: match ? "structured_text" : "unstructured_text",
      inferredFields,
      missingFields,
      wasRedacted,
    },
  };
}

export function parseAndRedactLogs(options: ParseLogsOptions): ParseLogsResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES_PER_UPLOAD;

  const byteLength = Buffer.byteLength(options.content, "utf8");
  if (byteLength > maxBytes) {
    throw new LogUploadLimitError(
      `Log upload exceeds maximum size of ${maxBytes} bytes`,
    );
  }

  const lines = options.content.split(/\r?\n/);
  if (lines.length > maxLines) {
    throw new LogUploadLimitError(
      `Log upload exceeds maximum line count of ${maxLines}`,
    );
  }

  const fallbackTs =
    options.fallbackTimestamp ?? new Date("1970-01-01T00:00:00.000Z").toISOString();

  const events: ParsedLogEventInput[] = [];
  let skippedEmptyLines = 0;
  let redactedEventCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      skippedEmptyLines += 1;
      continue;
    }

    const parsed =
      parseJsonLine(trimmed, options, fallbackTs) ??
      parseTextLine(trimmed, options, fallbackTs);

    if (parsed.wasRedacted) {
      redactedEventCount += 1;
    }

    events.push({
      ...parsed,
      sourceFile: options.sourceFile,
      sourceLine: i + 1,
    });
  }

  return {
    events,
    skippedEmptyLines,
    redactedEventCount,
  };
}
