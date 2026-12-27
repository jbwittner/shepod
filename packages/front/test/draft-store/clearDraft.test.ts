import { describe, expect, it } from "vitest";

import { clearDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, FakeStorage, savedDraft } from "../helpers.ts";

describe("clearDraft", () => {
  it("removes the draft of this conversation only", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello"));
    storage.setItem("shepod.draft.new", savedDraft("Other"));
    storage.setItem("shepod.theme", "light");
    clearDraft(storage, CONVERSATION_ID);
    expect([...storage.entries.keys()]).toEqual(["shepod.draft.new", "shepod.theme"]);
  });

  it("ignores a storage that throws", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(() => {
      clearDraft(storage, CONVERSATION_ID);
    }).not.toThrow();
  });
});
