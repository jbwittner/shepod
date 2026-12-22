import { describe, expect, it } from "vitest";

import { requestedModel } from "../../src/lib/model-choice.ts";

describe("requestedModel", () => {
  it("names the selected model", () => {
    expect(requestedModel("claude-haiku-5-5")).toBe("claude-haiku-5-5");
  });

  it("names none for the profile's", () => {
    expect(requestedModel("")).toBeUndefined();
  });
});
