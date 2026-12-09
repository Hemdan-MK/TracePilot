import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  createLogger,
  redactText,
  resolveRequestId,
} from "../src/index.js";

describe("observability", () => {
  it("redacts sensitive fields in structured logs", () => {
    const chunks: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    });

    const logger = createLogger({
      service: "test-service",
      level: "info",
      destination,
    });

    logger.info(
      {
        requestId: "req-123",
        token: "super-secret-token",
        nested: { apiKey: "secret-key", safe: "visible" },
      },
      "checking redaction",
    );

    const parsed = JSON.parse(chunks.join("")) as Record<string, unknown>;
    expect(parsed["service"]).toBe("test-service");
    expect(parsed["requestId"]).toBe("req-123");
    expect(parsed["token"]).toBe("[REDACTED]");
    expect((parsed["nested"] as Record<string, unknown>)["apiKey"]).toBe(
      "[REDACTED]",
    );
    expect((parsed["nested"] as Record<string, unknown>)["safe"]).toBe(
      "visible",
    );
  });

  it("redacts common secret patterns in text", () => {
    const input =
      "Authorization: Bearer abc123def456 token=mysecret ghp_1234567890abcdef sk-testkey12345678";
    const redacted = redactText(input);
    expect(redacted).not.toContain("abc123def456");
    expect(redacted).not.toContain("mysecret");
    expect(redacted).not.toContain("ghp_1234567890abcdef");
    expect(redacted).not.toContain("sk-testkey12345678");
  });

  it("preserves safe request IDs and replaces invalid or missing ones", () => {
    expect(resolveRequestId("req_abc-123")).toBe("req_abc-123");
    expect(resolveRequestId(["req-first", "req-second"])).toBe("req-first");

    const generatedFromMissing = resolveRequestId(undefined);
    expect(generatedFromMissing).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const generatedFromUnsafe = resolveRequestId("bad\nheader\rvalue");
    expect(generatedFromUnsafe).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });
});
