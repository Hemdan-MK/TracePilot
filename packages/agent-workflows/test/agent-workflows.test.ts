import { describe, expect, it } from "vitest";
import type { LlmProviderAdapter } from "@tracepilot/llm";
import {
  assertValidTransition,
  InvalidWorkflowTransitionError,
  validateReportEvidenceReferences,
} from "../src/index.js";

describe("agent-workflows", () => {
  it("enforces valid workflow state transitions", () => {
    expect(() =>
      assertValidTransition("created", "validating"),
    ).not.toThrow();
    expect(() =>
      assertValidTransition("report_ready", "patch_proposed"),
    ).not.toThrow();

    expect(() =>
      assertValidTransition("created", "pr_created"),
    ).toThrow(InvalidWorkflowTransitionError);
    expect(() =>
      assertValidTransition("report_ready", "pr_created"),
    ).toThrow(InvalidWorkflowTransitionError);
    expect(() =>
      assertValidTransition("cancelled", "validating"),
    ).toThrow(InvalidWorkflowTransitionError);
  });

  it("rejects fabricated evidence IDs in synthesized reports", () => {
    const adapterOutput = {
      summary: "Summary",
      observedFacts: [
        {
          claimType: "observed_fact" as const,
          statement: "Fake claim",
          evidenceIds: ["ev-does-not-exist"],
        },
      ],
      hypotheses: [
        {
          claimType: "hypothesis" as const,
          title: "H1",
          description: "Desc",
          isLeading: true,
          supportingEvidenceIds: [],
          contradictingEvidenceIds: [],
          confidenceRationale: "Low",
        },
      ],
      recommendations: [],
      unknowns: [],
    };

    expect(() =>
      validateReportEvidenceReferences(adapterOutput, []),
    ).toThrow(/unknown evidence IDs/);

    // Ensure type compatibility with LlmProviderAdapter
    const _unused: LlmProviderAdapter | null = null;
    expect(_unused).toBeNull();
  });
});
