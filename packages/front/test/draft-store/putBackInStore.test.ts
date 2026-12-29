import { describe, expect, it } from "vitest";

import { putBackInStore, readDraft } from "../../src/lib/draft-store.ts";
import { attachmentOf, CONVERSATION_ID, DRAFT_KEY, FakeStorage } from "../helpers.ts";

describe("putBackInStore", () => {
  it("is the whole draft when there was none", () => {
    const storage = new FakeStorage();
    expect(putBackInStore(storage, CONVERSATION_ID, { text: "Old" }, 5)).toBe(true);
    expect(readDraft(storage, CONVERSATION_ID)).toEqual({ text: "Old", savedAt: 5 });
  });

  it("puts the text before what the draft holds, and keeps its model", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, JSON.stringify({ text: "New", model: "opus", savedAt: 1 }));
    putBackInStore(storage, CONVERSATION_ID, { text: "Old" }, 5);
    const stored = { text: "Old\n\nNew", model: "opus", savedAt: 5 };
    expect(readDraft(storage, CONVERSATION_ID)).toEqual(stored);
  });

  it("puts the files back too, before those of the draft", () => {
    const storage = new FakeStorage();
    const [old, current] = [attachmentOf(), attachmentOf()];
    storage.setItem(DRAFT_KEY, JSON.stringify({ text: "New", attachments: [current], savedAt: 1 }));
    putBackInStore(storage, CONVERSATION_ID, { text: "Old", attachments: [old] }, 5);
    expect(readDraft(storage, CONVERSATION_ID)?.attachments).toEqual([old, current]);
  });

  it("is false when the browser refuses", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(putBackInStore(storage, CONVERSATION_ID, { text: "Old" }, 5)).toBe(false);
  });
});
