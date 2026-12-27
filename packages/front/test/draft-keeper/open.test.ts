import { describe, expect, it } from "vitest";

import { DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.open", () => {
  it("gives the saved draft", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello", 5));
    expect(draftKeeperOf(storage).keeper.open()).toEqual({ text: "Hello", savedAt: 5 });
  });

  it("gives nothing without a draft, or when the storage is blocked", () => {
    const storage = new FakeStorage();
    expect(draftKeeperOf(storage).keeper.open()).toBeUndefined();
    storage.isBlocked = true;
    expect(draftKeeperOf(storage).keeper.open()).toBeUndefined();
  });
});
