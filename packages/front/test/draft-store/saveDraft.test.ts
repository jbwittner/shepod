import { describe, expect, it } from "vitest";

import { readDraft, saveDraft } from "../../src/lib/draft-store.ts";
import { attachmentOf, CONVERSATION_ID, DRAFT_KEY, FakeStorage, savedDraft } from "../helpers.ts";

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

  it("keeps a draft without a text while it holds files", () => {
    const storage = new FakeStorage();
    const content = { text: "", attachments: [attachmentOf()] };
    saveDraft(storage, CONVERSATION_ID, content, NOW);
    expect(readDraft(storage, CONVERSATION_ID)).toEqual({ ...content, savedAt: NOW });
    saveDraft(storage, CONVERSATION_ID, { text: "", attachments: [] }, NOW);
    expect(storage.length).toBe(0);
  });

  it("announces the removal by an empty text first", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello"));
    storage.changes.length = 0;
    saveDraft(storage, CONVERSATION_ID, { text: "" }, NOW);
    expect(storage.changes).toEqual([
      { key: DRAFT_KEY, newValue: savedDraft("", 0) },
      { key: DRAFT_KEY, newValue: null },
    ]);
  });

  it("removes the draft of a storage that refuses to write", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello"));
    storage.isRefusing = true;
    saveDraft(storage, CONVERSATION_ID, { text: "" }, NOW);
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

  it("answers false for a text too large, and writes back every draft that it removed", () => {
    const storage = fullStorage();
    storage.entries.set(DRAFT_KEY, savedDraft("Before"));
    storage.entries.set("shepod.draft.damaged", "{");
    const before = Object.fromEntries(storage.entries);
    storage.maxEntries = Number.POSITIVE_INFINITY;
    storage.maxValueLength = 100;
    expect(saveDraft(storage, CONVERSATION_ID, { text: "x".repeat(101) }, NOW)).toBe(false);
    expect(Object.fromEntries(storage.entries)).toEqual(before);
  });

  it("removes a draft to make room without an empty text", () => {
    const storage = fullStorage();
    storage.changes.length = 0;
    saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW);
    expect(storage.changes[0]).toEqual({ key: "shepod.draft.oldest", newValue: null });
  });

  it("answers false when the storage refuses to write and to remove", () => {
    const storage = fullStorage();
    storage.removeItem = () => {
      throw new Error("storage disabled");
    };
    expect(saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW)).toBe(false);
  });

  it("answers false in a blocked storage, and true for an empty text, which has nothing to keep", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(saveDraft(storage, CONVERSATION_ID, { text: "Hello" }, NOW)).toBe(false);
    expect(saveDraft(storage, CONVERSATION_ID, { text: "" }, NOW)).toBe(true);
  });
});
