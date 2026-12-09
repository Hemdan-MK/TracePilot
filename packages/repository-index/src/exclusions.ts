export const DEFAULT_MAX_FILE_BYTES = 256 * 1024; // 256 KB

const EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "coverage",
  "vendor",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".woff",
  ".woff2",
]);

const GENERATED_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
]);

const SECRET_FILE_PATTERNS: readonly RegExp[] = [
  /(^|\/)\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx)$/i,
  /(^|\/)(id_rsa|id_ed25519|credentials\.json)$/i,
];

const SECRET_CONTENT_PATTERNS: readonly RegExp[] = [
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/,
  /\bsk-(?:live-|test-|proj-)?[A-Za-z0-9_-]{12,}\b/,
  /\b(?:AWS_SECRET_ACCESS_KEY|STRIPE_SECRET_KEY|DATABASE_PASSWORD|GITHUB_CLIENT_SECRET)\s*=\s*['"]?[^\s'"]{8,}/,
];

export interface GitIgnoreRule {
  pattern: string;
  isDirOnly: boolean;
}

export function parseGitIgnore(content: string): GitIgnoreRule[] {
  const rules: GitIgnoreRule[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) {
      continue;
    }
    const isDirOnly = line.endsWith("/");
    const pattern = line.replace(/^\/+/, "").replace(/\/+$/, "");
    if (pattern) {
      rules.push({ pattern, isDirOnly });
    }
  }
  return rules;
}

function matchesGitIgnoreRule(filePath: string, rule: GitIgnoreRule): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalized.split("/");

  if (rule.isDirOnly) {
    return segments.slice(0, -1).includes(rule.pattern);
  }

  if (rule.pattern.startsWith("*.")) {
    const suffix = rule.pattern.slice(1);
    return normalized.endsWith(suffix);
  }

  return (
    normalized === rule.pattern ||
    normalized.startsWith(`${rule.pattern}/`) ||
    segments.includes(rule.pattern)
  );
}

export function containsLikelySecret(content: string): boolean {
  return SECRET_CONTENT_PATTERNS.some((pattern) => pattern.test(content));
}

export function getFileExclusionReason(options: {
  path: string;
  content: string;
  sizeBytes: number;
  gitIgnoreRules: readonly GitIgnoreRule[];
  maxFileBytes?: number;
}): string | null {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const normalized = options.path.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalized.split("/");
  const baseName = segments[segments.length - 1] ?? "";
  const dotIdx = baseName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? baseName.slice(dotIdx).toLowerCase() : "";

  for (const seg of segments.slice(0, -1)) {
    if (EXCLUDED_DIRS.has(seg)) {
      return "excluded_directory";
    }
  }

  if (SECRET_FILE_PATTERNS.some((p) => p.test(normalized))) {
    return "secret_file_pattern";
  }

  if (BINARY_EXTENSIONS.has(ext) || options.content.includes("\u0000")) {
    return "binary_file";
  }

  if (
    GENERATED_FILES.has(baseName) ||
    baseName.endsWith(".min.js") ||
    baseName.endsWith(".min.css") ||
    baseName.endsWith(".bundle.js")
  ) {
    return "generated_file";
  }

  if (options.sizeBytes > maxFileBytes) {
    return "oversized_file";
  }

  if (options.gitIgnoreRules.some((rule) => matchesGitIgnoreRule(normalized, rule))) {
    return "gitignore";
  }

  if (containsLikelySecret(options.content)) {
    return "likely_secret";
  }

  return null;
}
