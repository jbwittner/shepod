import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.flush", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves at once the text that waits, and only once", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One");
    vi.advanceTimersByTime(300);
    expect(storage.changes).toHaveLength(1);
  });

  it("writes nothing when the text is already saved", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(300);
    keeper.flush();
    keeper.write({ text: "One" });
    keeper.flush();
    expect(storage.changes).toHaveLength(1);
  });

  it("tries again a save that was refused", () => {
    const storage = new FakeStorage();
    const { keeper, refusals } = draftKeeperOf(storage);
    storage.isRefusing = true;
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(300);
    storage.isRefusing = false;
    keeper.flush();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One");
    expect(refusals).toEqual([true, false]);
  });

  it("leaves the draft of another tab when a text taken back is emptied, but removes its own", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old" });
    storage.setItem(DRAFT_KEY, savedDraft("Typed elsewhere"));
    keeper.write({ text: "" });
    keeper.flush();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Typed elsewhere");
    keeper.saveNow({ text: "Older" });
    keeper.write({ text: "" });
    keeper.flush();
    expect(readDraft(storage, CONVERSATION_ID)).toBeUndefined();
  });
});
