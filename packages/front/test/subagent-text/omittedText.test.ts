import { describe, expect, it } from "vitest";

import { omittedText } from "../../src/lib/subagent-text.ts";

describe("omittedText", () => {
  it("says how many steps are missing", () => {
    expect(omittedText({ steps: [], omittedSteps: 1 })).toBe("1 more step was not kept.");
    expect(omittedText({ steps: [], omittedSteps: 7 })).toBe("7 more steps were not kept.");
  });

  it("says that only the first steps are kept, before their number is known", () => {
    const steps = Array.from({ length: 200 }, () => ({ kind: "text", text: "Hi" }) as const);
    expect(omittedText({ steps, omittedSteps: 0 })).toBe("Only the first 200 steps are kept.");
    expect(omittedText({ steps: steps.slice(1), omittedSteps: 0 })).toBe("");
    expect(omittedText({ steps, omittedSteps: 3 })).toBe("3 more steps were not kept.");
  });

  it("says nothing when none is", () => {
    expect(omittedText({ steps: [], omittedSteps: 0 })).toBe("");
  });
});
