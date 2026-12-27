import { describe, expect, it } from "vitest";

import { stepsText } from "../../src/lib/subagent-text.ts";

const STEP = { kind: "text", text: "Hi" } as const;

describe("stepsText", () => {
  it("says how many steps the sub-agent made, those that are not kept included", () => {
    expect(stepsText({ steps: [STEP], omittedSteps: 0 })).toBe("1 step");
    expect(stepsText({ steps: [STEP, STEP], omittedSteps: 10 })).toBe("12 steps");
  });

  it("says nothing before the first step", () => {
    expect(stepsText({ task: "Review it.", steps: [], omittedSteps: 0 })).toBe("");
  });
});
