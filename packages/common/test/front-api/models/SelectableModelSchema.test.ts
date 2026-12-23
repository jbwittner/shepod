import { describe, expect, it } from "vitest";

import { isModelOf, SELECTABLE_MODELS, SelectableModelSchema } from "../../../src/index.ts";

describe("SelectableModelSchema", () => {
  it("accepts every model of the list, each one the full name of a model of Claude Code", () => {
    for (const model of SELECTABLE_MODELS) {
      expect(SelectableModelSchema.parse(model)).toBe(model);
      expect(isModelOf("claude-code", model)).toBe(true);
    }
  });

  it("rejects an alias, an unknown model and an empty name", () => {
    expect(SelectableModelSchema.safeParse("opus").success).toBe(false);
    expect(SelectableModelSchema.safeParse("claude-unknown-1").success).toBe(false);
    expect(SelectableModelSchema.safeParse("").success).toBe(false);
  });
});
