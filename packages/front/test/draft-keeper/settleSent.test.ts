import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, draftKeeperOf, FakeStorage } from "../helpers.ts";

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
    keeper.settleSent("One");
    expect(storage.length).toBe(0);
  });

  it("cancels the save of the text sent that still waits", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.settleSent("One");
    vi.advanceTimersByTime(300);
    keeper.flush();
    expect(storage.writeCount).toBe(0);
  });

  it("keeps the entry of another text saved since", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.write({ text: "Two" });
    keeper.flush();
    keeper.settleSent("One");
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("still saves another text written since, which waits", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.write({ text: "Two" });
    keeper.settleSent("One");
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
    keeper.settleSent("One");
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("saves the same text again when it is written after it was sent", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.settleSent("One");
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
      keeper.settleSent("One");
    }).not.toThrow();
  });
});
