import { describe, expect, it } from "vitest";

import { areDraftsCleared, clearEveryDraft } from "../../src/lib/draft-store.ts";
import { DRAFT_KEY, FakeStorage } from "../helpers.ts";

describe("areDraftsCleared", () => {
  it("is true once for a sign-out in another tab, and false for any other change", () => {
    const storage = new FakeStorage();
    clearEveryDraft(storage);
    expect(storage.changes.map(areDraftsCleared)).toEqual([true, false]);
    expect(areDraftsCleared({ key: DRAFT_KEY, newValue: null })).toBe(false);
    expect(areDraftsCleared({ key: null, newValue: null })).toBe(false);
  });
});
