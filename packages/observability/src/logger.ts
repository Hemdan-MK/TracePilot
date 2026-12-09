import pino, { type DestinationStream, type Logger as PinoLogger } from "pino";

export type Logger = PinoLogger;

export interface CreateLoggerOptions {
  service: string;
  level?: string;
  destination?: DestinationStream;
}

const REDACT_PATHS: string[] = [
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "apiKey",
  "api_key",
  "authorization",
  "cookie",
  "SESSION_SECRET",
  "LLM_API_KEY",
  "GITHUB_CLIENT_SECRET",
  "OBJECT_STORAGE_SECRET_KEY",
  "LANGFUSE_SECRET_KEY",
  "*.password",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.secret",
  "*.apiKey",
  "*.api_key",
  "*.authorization",
  "*.cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "headers.authorization",
  "headers.cookie",
];

const SECRET_TEXT_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  {
    pattern: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: "Bearer [REDACTED]",
  },
  {
    pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/g,
    replacement: "[REDACTED_GITHUB_TOKEN]",
  },
  {
    pattern: /\bsk-[A-Za-z0-9_-]{12,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    pattern: /((?:password|secret|token|api_key|apiKey)\s*[:=]\s*)([^\s,;]+)/gi,
    replacement: "$1[REDACTED]",
  },
];

export function redactText(input: string): string {
  let output = input;
  for (const { pattern, replacement } of SECRET_TEXT_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

export function createLogger(options: CreateLoggerOptions): Logger {
  const pinoOptions: pino.LoggerOptions = {
    level: options.level ?? "info",
    base: {
      service: options.service,
    },
    redact: {
      paths: REDACT_PATHS,
      censor: "[REDACTED]",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (options.destination) {
    return pino(pinoOptions, options.destination);
  }
  return pino(pinoOptions);
}
