import { describe, expect, it } from "vitest";

import { isSameChoice } from "#lib/draft-store.ts";

describe("isSameChoice", () => {
  it("is true for an equal object built again", () => {
    expect(isSameChoice({ agent: "demo", model: "opus" }, { agent: "demo", model: "opus" })).toBe(
      true,
    );
  });

  it("does not tell a missing field from an undefined one", () => {
    expect(isSameChoice({}, { agent: undefined, model: undefined })).toBe(true);
  });

  it("is false for another model or another agent", () => {
    expect(isSameChoice({ model: "opus" }, { model: "" })).toBe(false);
    expect(isSameChoice({ agent: "demo" }, { agent: "other" })).toBe(false);
  });
});
