import { describe, expect, it } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, FakeStorage, savedDraft } from "../helpers.ts";

describe("readDraft", () => {
  it("gives the draft of this conversation", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello", 5));
    storage.setItem("shepod.draft.new", savedDraft("Other", 6));
    expect(readDraft(storage, CONVERSATION_ID)).toEqual({ text: "Hello", savedAt: 5 });
  });

  it("gives nothing when no draft was saved", () => {
    expect(readDraft(new FakeStorage(), CONVERSATION_ID)).toBeUndefined();
  });

  it("gives nothing for an entry left with an empty text", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft(""));
    expect(readDraft(storage, CONVERSATION_ID)).toBeUndefined();
  });

  it("gives nothing when the storage cannot be read", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(readDraft(storage, CONVERSATION_ID)).toBeUndefined();
  });
});
