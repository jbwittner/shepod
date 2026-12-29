import { describe, expect, it } from "vitest";

import { pruneDrafts } from "../../src/lib/draft-store.ts";
import { attachmentOf, DRAFT_KEY, FakeStorage, savedDraft } from "../helpers.ts";

const NOW = Date.parse("2026-12-27T10:00:00.000Z");
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

describe("pruneDrafts", () => {
  it("removes a draft older than 30 days, and keeps one of 30 days", () => {
    const storage = new FakeStorage();
    storage.setItem("shepod.draft.old", savedDraft("Old", NOW - THIRTY_DAYS_MS - 1));
    storage.setItem("shepod.draft.limit", savedDraft("Limit", NOW - THIRTY_DAYS_MS));
    pruneDrafts(storage, NOW);
    expect([...storage.entries.keys()]).toEqual(["shepod.draft.limit"]);
  });

  it("removes the 2 oldest of 52 drafts, and nothing that is not a draft", () => {
    const storage = new FakeStorage();
    storage.setItem("shepod.theme", "light");
    // The first ones written are the most recent: draft 51 is the oldest.
    for (let age = 0; age < 52; age += 1) {
      storage.setItem(`shepod.draft.${String(age)}`, savedDraft("Hello", NOW - age));
    }
    pruneDrafts(storage, NOW);
    const keys = [...storage.entries.keys()];
    expect(keys).toHaveLength(51);
    expect(keys).toContain("shepod.theme");
    expect(keys).toContain("shepod.draft.49");
    expect(keys).not.toContain("shepod.draft.50");
    expect(keys).not.toContain("shepod.draft.51");
  });

  it("removes an entry left with an empty text", () => {
    const storage = new FakeStorage();
    storage.setItem("shepod.draft.new", savedDraft("", NOW));
    pruneDrafts(storage, NOW);
    expect(storage.length).toBe(0);
  });

  it("removes without an empty text, which would empty the input of another tab", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Old", NOW - THIRTY_DAYS_MS - 1));
    storage.changes.length = 0;
    pruneDrafts(storage, NOW);
    expect(storage.changes).toEqual([{ key: DRAFT_KEY, newValue: null }]);
  });

  it("removes a damaged draft", () => {
    const storage = new FakeStorage();
    storage.setItem("shepod.draft.new", "{");
    pruneDrafts(storage, NOW);
    expect(storage.length).toBe(0);
  });

  it("ignores a storage that throws", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(() => {
      pruneDrafts(storage, NOW);
    }).not.toThrow();
  });

  it("removes no draft that it cannot read", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Hello", NOW));
    storage.getItem = () => {
      throw new Error("storage disabled");
    };
    pruneDrafts(storage, NOW);
    expect(storage.length).toBe(1);
  });

  it("does not take a recent draft with files only for a damaged one", () => {
    const storage = new FakeStorage();
    const files = JSON.stringify({ text: "", attachments: [attachmentOf()], savedAt: NOW });
    storage.setItem("shepod.draft.files", files);
    pruneDrafts(storage, NOW);
    expect(storage.length).toBe(1);
  });
});
