import { describe, expect, it } from "vitest";

import { selectedModel } from "../../src/lib/model-choice.ts";

const PROFILE = "claude-opus-5-6";

describe("selectedModel", () => {
  it("is the profile's when nothing was chosen", () => {
    expect(selectedModel(undefined, undefined, PROFILE)).toBe("");
  });

  it("is the one recorded with the conversation, until the user picks another", () => {
    expect(selectedModel(undefined, "claude-haiku-5-5", PROFILE)).toBe("claude-haiku-5-5");
    expect(selectedModel("claude-sonnet-5-6", "claude-haiku-5-5", PROFILE)).toBe(
      "claude-sonnet-5-6",
    );
  });

  it("goes back to the profile's when the user picks it", () => {
    expect(selectedModel("", "claude-haiku-5-5", PROFILE)).toBe("");
  });

  it("is the profile's for a model that has left the list, or that the profile now uses", () => {
    expect(selectedModel(undefined, "claude-retired-1", PROFILE)).toBe("");
    expect(selectedModel(undefined, PROFILE, PROFILE)).toBe("");
  });

  it("is the profile's without a profile, whatever was recorded", () => {
    expect(selectedModel(undefined, "claude-haiku-5-5", undefined)).toBe("");
  });
});
