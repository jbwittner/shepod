import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.follow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes the text of another tab when its own is the last one saved", () => {
    const { keeper, followed } = draftKeeperOf(new FakeStorage());
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Three") });
    expect(followed).toEqual(["Two", "Three"]);
  });

  it.each([
    ["the entry was removed", DRAFT_KEY],
    ["the whole storage was cleared", null],
  ])("empties the text when %s", (_case, key) => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("One"));
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.open();
    keeper.follow({ key, newValue: null });
    expect(followed).toEqual([""]);
  });

  it("keeps its own text when the user typed since, and saves it last", () => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.write({ text: "One two" });
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    expect(followed).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One two");
  });

  it("saves its own text over the other tab's when the user typed it back", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.write({ text: "One two" });
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    keeper.write({ text: "One" });
    keeper.flush();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One");
  });

  it("keeps a text whose save was refused", () => {
    const storage = new FakeStorage();
    storage.isRefusing = true;
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    vi.advanceTimersByTime(300);
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    expect(followed).toEqual([]);
  });

  it("does not save its former text over the one that it took", () => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.write({ text: "One", model: "opus" });
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    vi.advanceTimersByTime(300);
    expect(followed).toEqual(["Two"]);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("says nothing when the other tab saved the text that it shows", () => {
    const { keeper, followed } = draftKeeperOf(new FakeStorage());
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("One") });
    expect(followed).toEqual([]);
  });

  it("ignores another key", () => {
    const { keeper, followed } = draftKeeperOf(new FakeStorage());
    keeper.follow({ key: "shepod.draft.new", newValue: savedDraft("Two") });
    expect(followed).toEqual([]);
  });
});
