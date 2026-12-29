import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.settleSent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("removes the entry that holds the text sent", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.settleSent({ text: "One" });
    expect(storage.length).toBe(0);
  });

  it("cancels the save of the text sent that still waits", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.settleSent({ text: "One" });
    vi.advanceTimersByTime(300);
    keeper.flush();
    expect(storage.changes).toHaveLength(0);
  });

  it("removes the older text saved when the one sent still waits", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "fix it" });
    keeper.flush();
    keeper.write({ text: "fix it now" });
    keeper.settleSent({ text: "fix it now" });
    vi.advanceTimersByTime(300);
    expect(storage.length).toBe(0);
  });

  it("removes the older text saved when the save of the one sent was refused", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "fix it" });
    keeper.flush();
    storage.isRefusing = true;
    keeper.write({ text: "fix it now" });
    keeper.flush();
    keeper.settleSent({ text: "fix it now" });
    expect(storage.length).toBe(0);
  });

  it("keeps a third text that another tab saved, once the input is emptied too", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "fix it" });
    keeper.flush();
    keeper.write({ text: "fix it now" });
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    keeper.settleSent({ text: "fix it now" });
    keeper.write({ text: "" });
    keeper.flush();
    expect(storage.getItem(DRAFT_KEY)).toBe(savedDraft("Two"));
  });

  it("keeps the entry of another text saved since", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.write({ text: "Two" });
    keeper.flush();
    keeper.settleSent({ text: "One" });
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("still saves another text written since, which waits", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.write({ text: "Two" });
    keeper.settleSent({ text: "One" });
    expect(storage.length).toBe(0);
    vi.advanceTimersByTime(300);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("keeps the text that the same conversation, opened again, saved since", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    const reopened = draftKeeperOf(storage).keeper;
    reopened.write({ text: "Two" });
    reopened.flush();
    keeper.settleSent({ text: "One" });
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("saves the same text again when it is written after it was sent", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.settleSent({ text: "One" });
    keeper.write({ text: "One" });
    keeper.flush();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One");
  });

  it("ignores a storage that throws", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    storage.isBlocked = true;
    expect(() => {
      keeper.settleSent({ text: "One" });
    }).not.toThrow();
  });
});
