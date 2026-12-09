export {
  containsLikelySecret,
  DEFAULT_MAX_FILE_BYTES,
  getFileExclusionReason,
  parseGitIgnore,
  type GitIgnoreRule,
} from "./exclusions.js";
export {
  DEFAULT_MAX_CHUNK_LINES,
  indexRepositorySnapshot,
  type IndexedCodeChunkRecord,
  type IndexedFileRecord,
  type IndexSnapshotResult,
} from "./indexer.js";
