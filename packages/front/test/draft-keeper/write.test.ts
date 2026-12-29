import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.write", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves once, 300 ms after the last change, the last text", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(299);
    keeper.write({ text: "One two", model: "opus" });
    vi.advanceTimersByTime(299);
    expect(storage.changes).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(storage.changes).toHaveLength(1);
    expect(readDraft(storage, CONVERSATION_ID)).toEqual({
      text: "One two",
      model: "opus",
      savedAt: Date.now(),
    });
  });

  it("saves another model picked for the same text", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One", model: "opus" });
    vi.advanceTimersByTime(300);
    keeper.write({ text: "One", model: "sonnet" });
    vi.advanceTimersByTime(300);
    expect(readDraft(storage, CONVERSATION_ID)?.model).toBe("sonnet");
  });

  it("writes nothing for the draft that it opened", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("One"));
    const { keeper } = draftKeeperOf(storage);
    keeper.open();
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(300);
    expect(storage.getItem(DRAFT_KEY)).toBe(savedDraft("One"));
  });

  it("removes nothing when its text is still empty: another tab may have saved one", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.open();
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.write({ text: "", model: "opus" });
    vi.advanceTimersByTime(300);
    expect(storage.getItem(DRAFT_KEY)).toBe(savedDraft("Two"));
  });

  it("says that a save was refused, then that the next one was not", () => {
    const storage = new FakeStorage();
    const { keeper, refusals } = draftKeeperOf(storage);
    storage.isRefusing = true;
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(300);
    expect(refusals).toEqual([true]);
    storage.isRefusing = false;
    keeper.write({ text: "One two" });
    vi.advanceTimersByTime(300);
    expect(refusals).toEqual([true, false]);
  });

  it("says that nothing is refused any more once the text is the saved one again", () => {
    const storage = new FakeStorage();
    const { keeper, refusals } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(300);
    storage.isRefusing = true;
    keeper.write({ text: "One two" });
    vi.advanceTimersByTime(300);
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(300);
    expect(refusals).toEqual([false, true, false]);
  });
});
