import { describe, expect, it } from "vitest";

import { saveDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, FakeStorage, savedDraft } from "../helpers.ts";

const NOW = 100;

/** A storage full with the theme and two drafts, the oldest of which was not written first. */
function fullStorage(): FakeStorage {
  const storage = new FakeStorage();
  storage.setItem("shepod.theme", "light");
  storage.setItem("shepod.draft.recent", savedDraft("Recent", 20));
  storage.setItem("shepod.draft.oldest", savedDraft("Oldest", 10));
  storage.maxEntries = storage.length;
  return storage;
}

describe("saveDraft", () => {
  it("writes the text, the choices and the date under the key of the conversation", () => {
    const storage = new FakeStorage();
    const content = { text: "Hello", model: "opus", agent: "demo" };
    expect(saveDraft(storage, CONVERSATION_ID, content, NOW)).toBe(true);
    expect(JSON.parse(storage.getItem(DRAFT_KEY) ?? "")).toEqual({ ...content, savedAt: NOW });
  });

  it("removes the entry when the text is empty", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello"));
    expect(saveDraft(storage, CONVERSATION_ID, { text: "", model: "opus" }, NOW)).toBe(true);
    expect(storage.length).toBe(0);
  });

  it("removes the oldest draft of a full storage, then saves", () => {
    const storage = fullStorage();
    expect(saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW)).toBe(true);
    expect([...storage.entries.keys()]).toEqual(["shepod.theme", "shepod.draft.recent", DRAFT_KEY]);
  });

  it("removes a damaged draft of a full storage before a good one", () => {
    const storage = fullStorage();
    storage.setItem("shepod.draft.recent", "{");
    expect(saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW)).toBe(true);
    expect([...storage.entries.keys()]).toEqual(["shepod.theme", "shepod.draft.oldest", DRAFT_KEY]);
  });

  it("answers false when the storage still refuses, and keeps its own last save and the theme", () => {
    const storage = fullStorage();
    storage.entries.set(DRAFT_KEY, savedDraft("Before"));
    storage.isRefusing = true;
    expect(saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW)).toBe(false);
    expect([...storage.entries.keys()]).toEqual(["shepod.theme", DRAFT_KEY]);
    expect(storage.getItem(DRAFT_KEY)).toBe(savedDraft("Before"));
  });

  it("answers false when the storage refuses to write and to remove", () => {
    const storage = fullStorage();
    storage.removeItem = () => {
      throw new Error("storage disabled");
    };
    expect(saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW)).toBe(false);
  });

  it("survives a blocked storage, where only an empty text loses nothing", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW)).toBe(false);
    expect(saveDraft(storage, CONVERSATION_ID, { text: "" }, NOW)).toBe(true);
  });
});
