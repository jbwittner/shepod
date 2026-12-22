import { describe, expect, it } from "vitest";

import { modelOptions } from "../../src/lib/model-choice.ts";

describe("modelOptions", () => {
  it("starts with the profile's model, then gives the others of the list once", () => {
    expect(modelOptions("claude-opus-5-6")).toEqual([
      { value: "", label: "claude-opus-5-6 (profile)" },
      { value: "claude-fable-5-2", label: "claude-fable-5-2" },
      { value: "claude-sonnet-5-6", label: "claude-sonnet-5-6" },
      { value: "claude-haiku-5-5", label: "claude-haiku-5-5" },
    ]);
  });

  it("shows a profile's model that is not in the list, before the whole list", () => {
    const options = modelOptions("claude-opus-4-8");
    expect(options[0]).toEqual({ value: "", label: "claude-opus-4-8 (profile)" });
    expect(options).toHaveLength(5);
  });

  it("offers nothing without a profile", () => {
    expect(modelOptions(undefined)).toEqual([]);
  });
});
