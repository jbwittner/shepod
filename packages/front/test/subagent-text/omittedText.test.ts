import { describe, expect, it } from "vitest";

import { omittedText } from "../../src/lib/subagent-text.ts";

describe("omittedText", () => {
  it("says how many steps are missing", () => {
    expect(omittedText({ steps: [], omittedSteps: 1 })).toBe("1 more step was not kept.");
    expect(omittedText({ steps: [], omittedSteps: 7 })).toBe("7 more steps were not kept.");
  });

  it("says nothing when none is", () => {
    expect(omittedText({ steps: [], omittedSteps: 0 })).toBe("");
  });
});
