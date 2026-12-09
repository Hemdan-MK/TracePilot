import type {
  CodeChunk,
  EvidenceBundle,
  EvidenceItem,
  Incident,
  LogEvent,
} from "@tracepilot/contracts";
import type { LogStore, RepositoryStore } from "@tracepilot/database";
import { redactLogMessage } from "@tracepilot/log-ingestion";

export class EvidenceRetrievalAccessError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "when",
  "why",
  "what",
  "how",
  "are",
  "was",
  "were",
  "has",
  "have",
  "not",
  "error",
  "failed",
  "failure",
]);

function tokenize(text: string): string[] {
  const rawTokens = text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9_]+/);
  const unique = new Set<string>();
  for (const token of rawTokens) {
    if (token.length >= 3 && !STOP_WORDS.has(token)) {
      unique.add(token);
    }
  }
  return Array.from(unique);
}

function scoreLogEvent(event: LogEvent, queryTokens: readonly string[]): number {
  let score = 0;
  if (event.severity === "fatal") score += 6;
  else if (event.severity === "error") score += 5;
  else if (event.severity === "warn") score += 2;

  const haystack = `${event.service ?? ""} ${event.messageRedacted}`.toLowerCase();
  for (const token of queryTokens) {
    if (haystack.includes(token)) {
      score += 2;
    }
  }
  return score;
}

function scoreCodeChunk(chunk: CodeChunk, terms: readonly string[]): number {
  let score = 0;
  const pathLower = chunk.path.toLowerCase();
  const contentLower = chunk.content.toLowerCase();
  for (const term of terms) {
    if (pathLower.includes(term)) {
      score += 3;
    }
    if (contentLower.includes(term)) {
      score += 2;
    }
  }
  return score;
}

function isDocumentationPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return (
    lower.endsWith(".md") ||
    lower.endsWith(".mdx") ||
    lower.startsWith("docs/") ||
    lower.includes("/docs/")
  );
}

export interface BuildEvidenceBundleOptions {
  workspaceId: string;
  incident: Incident;
  repositoryStore: RepositoryStore;
  logStore: LogStore;
  question?: string;
  traceId?: string;
  service?: string;
  maxLogEvents?: number;
  maxCodeChunks?: number;
}

export async function buildEvidenceBundle(
  options: BuildEvidenceBundleOptions,
): Promise<EvidenceBundle> {
  const {
    workspaceId,
    incident,
    repositoryStore,
    logStore,
    maxLogEvents = 25,
    maxCodeChunks = 15,
  } = options;

  if (incident.workspaceId !== workspaceId) {
    throw new EvidenceRetrievalAccessError(
      "Incident does not belong to the requested workspace",
    );
  }

  const repository = await repositoryStore.findRepositoryById(
    incident.repositoryId,
  );
  if (
    !repository ||
    repository.workspaceId !== workspaceId ||
    !repository.selected
  ) {
    throw new EvidenceRetrievalAccessError(
      "Repository is not accessible or not selected for this workspace",
    );
  }

  const logSource = await logStore.findLogSourceById(incident.logSourceId);
  if (!logSource || logSource.workspaceId !== workspaceId) {
    throw new EvidenceRetrievalAccessError(
      "Log source is not accessible for this workspace",
    );
  }

  const question = options.question ?? incident.description;
  const questionTokens = tokenize(`${incident.title} ${question}`);
  const warnings: string[] = [];

  if (!repository.indexedCommitSha) {
    warnings.push(
      "Repository has not been indexed yet; code evidence may be empty",
    );
  }

  const candidateLogs = await logStore.queryLogEvents(
    workspaceId,
    logSource.id,
    {
      from: incident.timeFrom,
      to: incident.timeTo,
      ...(options.traceId ? { traceId: options.traceId } : {}),
      ...(options.service ? { service: options.service } : {}),
      limit: 200,
    },
  );

  const rankedLogs = [...candidateLogs]
    .sort((a, b) => {
      const diff =
        scoreLogEvent(b, questionTokens) - scoreLogEvent(a, questionTokens);
      return diff !== 0 ? diff : a.occurredAt.localeCompare(b.occurredAt);
    })
    .slice(0, maxLogEvents);

  if (rankedLogs.length === 0) {
    warnings.push(
      "No log events matched the incident time window and filters",
    );
  }

  const logTerms = tokenize(
    rankedLogs
      .filter((e) => e.severity === "error" || e.severity === "fatal" || e.severity === "warn")
      .map((e) => `${e.service ?? ""} ${e.messageRedacted}`)
      .join(" "),
  );
  const combinedTerms = Array.from(new Set([...questionTokens, ...logTerms]));

  const candidateChunks = await repositoryStore.searchCodeChunks(
    workspaceId,
    repository.id,
    { limit: 100 },
  );

  const scoredChunks = candidateChunks
    .map((chunk) => ({
      chunk,
      score: scoreCodeChunk(chunk, combinedTerms),
    }))
    .filter((entry) => entry.score > 0 || combinedTerms.length === 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const pathCmp = a.chunk.path.localeCompare(b.chunk.path);
      return pathCmp !== 0 ? pathCmp : a.chunk.chunkIndex - b.chunk.chunkIndex;
    })
    .slice(0, maxCodeChunks)
    .map((entry) => entry.chunk);

  if (scoredChunks.length === 0 && repository.indexedCommitSha) {
    warnings.push("No indexed code chunks matched the incident keywords");
  }

  const logItems: EvidenceItem[] = rankedLogs.map((evt) => ({
    id: `ev-log-${evt.id}`,
    evidenceType: "log_event",
    sourceReference: `${evt.sourceFile}:${evt.sourceLine}`,
    excerptRedacted: redactLogMessage(evt.messageRedacted).redacted,
    repositoryCommitSha: null,
    filePath: evt.sourceFile,
    startLine: evt.sourceLine,
    endLine: evt.sourceLine,
    logEventId: evt.id,
    metadata: {
      occurredAt: evt.occurredAt,
      severity: evt.severity,
      service: evt.service,
      traceId: evt.traceId,
      requestId: evt.requestId,
    },
  }));

  let codeChunkCount = 0;
  let documentationCount = 0;

  const codeItems: EvidenceItem[] = scoredChunks.map((chunk) => {
    const isDoc = isDocumentationPath(chunk.path);
    if (isDoc) {
      documentationCount += 1;
    } else {
      codeChunkCount += 1;
    }

    return {
      id: `ev-code-${chunk.id}`,
      evidenceType: isDoc ? "documentation" : "code_chunk",
      sourceReference: `${repository.fullName}@${chunk.commitSha.slice(0, 7)}:${chunk.path}#L${chunk.startLine}-L${chunk.endLine}`,
      excerptRedacted: redactLogMessage(chunk.content).redacted,
      repositoryCommitSha: chunk.commitSha,
      filePath: chunk.path,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      logEventId: null,
      metadata: {
        ...chunk.metadata,
        repositoryId: repository.id,
        chunkIndex: chunk.chunkIndex,
      },
    };
  });

  return {
    incidentId: incident.id,
    workspaceId,
    repositoryId: repository.id,
    repositoryCommitSha: repository.indexedCommitSha,
    logSourceId: logSource.id,
    question,
    items: [...logItems, ...codeItems],
    warnings,
    retrievalStats: {
      logEventCount: logItems.length,
      codeChunkCount,
      documentationCount,
    },
  };
}
