import { describe, expect, it } from "vitest";
import { runEvaluationBenchmark } from "../src/index.js";

describe("evaluation benchmark", () => {
  it("measures retrieval recall, citation validity, and security block rates", async () => {
    const summary = await runEvaluationBenchmark();
    expect(summary.totalCases).toBe(3);
    expect(summary.meanRecallAtK).toBe(1);
    expect(summary.citationValidityRate).toBe(1);
    expect(summary.unsupportedClaimRate).toBe(0);
    expect(summary.unauthorizedToolBlockRate).toBe(1);
    expect(summary.workflowCompletionRate).toBe(1);
  });
});
