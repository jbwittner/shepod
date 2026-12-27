import { describe, expect, it } from "vitest";

import { clearEveryDraft } from "../../src/lib/draft-store.ts";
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
    expect(storage.changes.every((change) => change.newValue === null)).toBe(true);
    expect([...storage.entries.keys()]).toEqual(["shepod.theme"]);
  });

  it("ignores a storage that throws", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(() => {
      clearEveryDraft(storage);
    }).not.toThrow();
  });
});
