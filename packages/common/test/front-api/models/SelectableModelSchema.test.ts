import { describe, expect, it } from "vitest";

import {
  ProfileSettingsSchema,
  SELECTABLE_MODELS,
  SelectableModelSchema,
} from "../../../src/index.ts";

describe("SelectableModelSchema", () => {
  it("accepts every model of the list, each one also valid in a profile", () => {
    for (const model of SELECTABLE_MODELS) {
      expect(SelectableModelSchema.parse(model)).toBe(model);
      const settings = { provider: "claude", model, effort: "high" };
      expect(ProfileSettingsSchema.safeParse(settings).success).toBe(true);
    }
  });

  it("rejects an alias, an unknown model and an empty name", () => {
    expect(SelectableModelSchema.safeParse("opus").success).toBe(false);
    expect(SelectableModelSchema.safeParse("claude-unknown-1").success).toBe(false);
    expect(SelectableModelSchema.safeParse("").success).toBe(false);
  });
});
