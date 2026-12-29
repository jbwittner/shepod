import { describe, expect, it } from "vitest";

import { clearEveryDraft, DRAFTS_CLEARED_KEY } from "../../src/lib/draft-store.ts";
import { DRAFT_KEY, FakeStorage, savedDraft } from "../helpers.ts";

describe("clearEveryDraft", () => {
  it("removes every draft, a damaged one too, and nothing else", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello"));
    storage.setItem("shepod.draft.new", "{");
    storage.setItem("shepod.theme", "light");
    storage.setItem("shepod.draft.other", savedDraft("Other"));
    storage.changes.length = 0;
    clearEveryDraft(storage);
    const draftChanges = storage.changes.filter((change) =>
      change.key?.startsWith("shepod.draft."),
    );
    expect(draftChanges.every((change) => change.newValue === null)).toBe(true);
    expect([...storage.entries.keys()]).toEqual(["shepod.theme"]);
  });

  it("tells the other tabs once the drafts are removed, even when there was none, and leaves no trace", () => {
    const storage = new FakeStorage();
    clearEveryDraft(storage);
    expect(storage.changes).toEqual([
      { key: DRAFTS_CLEARED_KEY, newValue: expect.any(String) as string },
      { key: DRAFTS_CLEARED_KEY, newValue: null },
    ]);
    expect(storage.length).toBe(0);
  });

  it("ignores a storage that throws", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(() => {
      clearEveryDraft(storage);
    }).not.toThrow();
  });
});
