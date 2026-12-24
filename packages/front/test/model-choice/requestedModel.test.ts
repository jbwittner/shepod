import { describe, expect, it } from "vitest";

import { requestedModel } from "../../src/lib/model-choice.ts";

describe("requestedModel", () => {
  it("names the selected model, whatever its provider", () => {
    expect(requestedModel("claude-haiku-5-5")).toBe("claude-haiku-5-5");
    expect(requestedModel("gpt-6-mini")).toBe("gpt-6-mini");
  });

  it("names none for the agent's default", () => {
    expect(requestedModel("")).toBeUndefined();
  });
});
