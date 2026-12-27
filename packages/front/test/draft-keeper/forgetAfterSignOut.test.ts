import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearEveryDraft, readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.forgetAfterSignOut", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["never saved", undefined],
    ["saved in an older version", "One"],
  ])("does not save a text typed just before another tab signs out, %s", (_case, saved) => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    if (saved !== undefined) {
      keeper.write({ text: saved });
      keeper.flush();
    }
    keeper.write({ text: "One two" });
    storage.changes.length = 0;
    clearEveryDraft(storage);
    for (const change of storage.changes) {
      keeper.forgetAfterSignOut(change);
    }
    vi.advanceTimersByTime(300);
    keeper.flush();
    expect(storage.length).toBe(0);
    expect(followed).toEqual([]);
  });

  it("removes a text that it saved before it learned of the sign-out", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    clearEveryDraft(storage);
    const changes = [...storage.changes];
    keeper.write({ text: "One" });
    keeper.flush();
    for (const change of changes) {
      keeper.forgetAfterSignOut(change);
    }
    expect(storage.length).toBe(0);
  });

  it("keeps the draft that another tab saved since", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    clearEveryDraft(storage);
    const changes = [...storage.changes];
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    for (const change of changes) {
      keeper.forgetAfterSignOut(change);
    }
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("saves a text typed after the sign-out", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    clearEveryDraft(storage);
    for (const change of storage.changes) {
      keeper.forgetAfterSignOut(change);
    }
    keeper.write({ text: "New" });
    vi.advanceTimersByTime(300);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("New");
  });

  it("still saves the text that waits when its entry was only removed to make room", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.forgetAfterSignOut({ key: DRAFT_KEY, newValue: null });
    vi.advanceTimersByTime(300);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One");
  });
});
