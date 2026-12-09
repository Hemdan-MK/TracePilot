import { redactText } from "@tracepilot/observability";

const EXTRA_SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED_AWS_KEY]",
  },
  {
    pattern:
      /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    pattern: /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/]+:)([^@\s/]+)(@)/g,
    replacement: "$1[REDACTED]$3",
  },
  {
    pattern: /((?:x-api-key|authorization|cookie)\s*[:=]\s*)([^\s,;]+)/gi,
    replacement: "$1[REDACTED]",
  },
];

export function redactLogMessage(
  input: string,
  extraPatterns: readonly RegExp[] = [],
): { redacted: string; wasRedacted: boolean } {
  let output = redactText(input);
  for (const { pattern, replacement } of EXTRA_SECRET_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  for (const custom of extraPatterns) {
    output = output.replace(custom, "[REDACTED]");
  }
  return {
    redacted: output,
    wasRedacted: output !== input,
  };
}
