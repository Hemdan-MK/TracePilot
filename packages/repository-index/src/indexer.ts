import { createHash } from "node:crypto";
import type { RepositorySnapshotFile } from "@tracepilot/github";
import {
  DEFAULT_MAX_FILE_BYTES,
  getFileExclusionReason,
  parseGitIgnore,
} from "./exclusions.js";

export const DEFAULT_MAX_CHUNK_LINES = 80;

export interface IndexedFileRecord {
  path: string;
  commitSha: string;
  language: string | null;
  contentHash: string;
  excludedReason: string | null;
}

export interface IndexedCodeChunkRecord {
  filePath: string;
  commitSha: string;
  chunkIndex: number;
  startLine: number;
  endLine: number;
  content: string;
  metadata: Record<string, unknown>;
}

export interface IndexSnapshotResult {
  commitSha: string;
  files: IndexedFileRecord[];
  chunks: IndexedCodeChunkRecord[];
}

function detectLanguage(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs"))
    return "javascript";
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".sql")) return "sql";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".md")) return "markdown";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
  return null;
}

export function indexRepositorySnapshot(options: {
  commitSha: string;
  files: readonly RepositorySnapshotFile[];
  maxFileBytes?: number;
  maxChunkLines?: number;
}): IndexSnapshotResult {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxChunkLines = options.maxChunkLines ?? DEFAULT_MAX_CHUNK_LINES;

  const gitIgnoreFile = options.files.find(
    (f) => f.path.replace(/^\/+/, "") === ".gitignore",
  );
  const gitIgnoreRules = gitIgnoreFile
    ? parseGitIgnore(gitIgnoreFile.content)
    : [];

  const indexedFiles: IndexedFileRecord[] = [];
  const indexedChunks: IndexedCodeChunkRecord[] = [];

  for (const file of options.files) {
    const normalizedPath = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
    const contentHash = createHash("sha256")
      .update(file.content, "utf8")
      .digest("hex");

    const excludedReason = getFileExclusionReason({
      path: normalizedPath,
      content: file.content,
      sizeBytes: file.sizeBytes,
      gitIgnoreRules,
      maxFileBytes,
    });

    const language = detectLanguage(normalizedPath);

    indexedFiles.push({
      path: normalizedPath,
      commitSha: options.commitSha,
      language,
      contentHash,
      excludedReason,
    });

    if (excludedReason !== null) {
      continue;
    }

    const lines = file.content.split(/\r?\n/);
    let chunkIndex = 0;

    for (let start = 0; start < lines.length; start += maxChunkLines) {
      const slice = lines.slice(start, start + maxChunkLines);
      const chunkContent = slice.join("\n");
      if (chunkContent.trim().length === 0) {
        continue;
      }

      indexedChunks.push({
        filePath: normalizedPath,
        commitSha: options.commitSha,
        chunkIndex,
        startLine: start + 1,
        endLine: start + slice.length,
        content: chunkContent,
        metadata: {
          language,
          contentHash,
        },
      });
      chunkIndex += 1;
    }
  }

  return {
    commitSha: options.commitSha,
    files: indexedFiles,
    chunks: indexedChunks,
  };
}
