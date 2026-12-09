import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  LogUploadLimitError,
  parseAndRedactLogs,
  redactLogMessage,
} from "../src/index.js";

const FIXTURE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/incident-checkout.log",
);

describe("log-ingestion", () => {
  it("deterministically parses fixture logs with 1-based line numbers and redacts secrets", () => {
    const content = readFileSync(FIXTURE_PATH, "utf8");
    const result = parseAndRedactLogs({
      sourceFile: "incident-checkout.log",
      content,
      fallbackTimestamp: "2026-12-01T00:00:00.000Z",
    });

    expect(result.skippedEmptyLines).toBe(2); // blank line 3 + trailing newline
    expect(result.redactedEventCount).toBe(3);
    expect(result.events).toHaveLength(4);

    const first = result.events[0]!;
    expect(first.sourceFile).toBe("incident-checkout.log");
    expect(first.sourceLine).toBe(1);
    expect(first.severity).toBe("info");
    expect(first.service).toBe("checkout-api");
    expect(first.traceId).toBe("tr-9001");
    expect(first.wasRedacted).toBe(false);

    const second = result.events[1]!;
    expect(second.sourceLine).toBe(2);
    expect(second.severity).toBe("error");
    expect(second.messageRedacted).not.toContain("secret-jwt-token-12345");
    expect(second.messageRedacted).toContain("[REDACTED]");

    const third = result.events[2]!;
    expect(third.sourceLine).toBe(4);
    expect(third.severity).toBe("warn");
    expect(third.service).toBe("payment-worker");
    expect(third.environment).toBe("staging");
    expect(third.traceId).toBe("tr-9001");
    expect(third.messageRedacted).not.toContain("supersecret");
    expect(third.messageRedacted).toContain("postgresql://admin:[REDACTED]@");

    const fourth = result.events[3]!;
    expect(fourth.sourceLine).toBe(5);
    expect(fourth.severity).toBe("unknown");
    expect(fourth.occurredAt).toBe("2026-12-01T00:00:00.000Z");
    expect(fourth.messageRedacted).not.toContain("AKIA1234567890ABCDEF");
    expect(fourth.metadata["inferredFields"]).toEqual(["occurredAt"]);
    expect(fourth.metadata["missingFields"]).toContain("severity");
  });

  it("enforces upload byte and line limits", () => {
    expect(() =>
      parseAndRedactLogs({
        sourceFile: "big.log",
        content: "a".repeat(200),
        maxBytes: 100,
      }),
    ).toThrow(LogUploadLimitError);

    expect(() =>
      parseAndRedactLogs({
        sourceFile: "many-lines.log",
        content: "line1\nline2\nline3\nline4",
        maxLines: 3,
      }),
    ).toThrow(LogUploadLimitError);
  });

  it("redacts private key blocks and custom patterns", () => {
    const { redacted, wasRedacted } = redactLogMessage(
      "key: -----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY----- custom=SECRET99",
      [/SECRET99/g],
    );
    expect(wasRedacted).toBe(true);
    expect(redacted).not.toContain("abc");
    expect(redacted).not.toContain("SECRET99");
  });
});
