import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearEveryDraft, readDraft } from "../../src/lib/draft-store.ts";
import { SignOutState } from "../../src/lib/sign-out-state.ts";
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
    clearEveryDraft(storage);
    keeper.forgetAfterSignOut();
    vi.advanceTimersByTime(300);
    keeper.flush();
    expect(storage.length).toBe(0);
    expect(followed).toEqual([]);
  });

  it("removes a text that it saved before it learned of the sign-out", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    clearEveryDraft(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.forgetAfterSignOut();
    expect(storage.length).toBe(0);
  });

  it("keeps the draft that another tab saved since", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    clearEveryDraft(storage);
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.forgetAfterSignOut();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Two");
  });

  it("saves nothing typed while the page is left, by any way, then keeps the texts of the next one", () => {
    const storage = new FakeStorage();
    const signOut = new SignOutState();
    const { keeper } = draftKeeperOf(storage, signOut);
    signOut.begin();
    keeper.forgetAfterSignOut();
    keeper.write({ text: "New" });
    vi.advanceTimersByTime(300);
    keeper.write({ text: "New one" });
    keeper.flush();
    keeper.saveNow({ text: "Old\n\nNew one" });
    keeper.write({ text: "New one again" });
    keeper.close();
    expect(storage.length).toBe(0);
    signOut.end();
    const next = draftKeeperOf(storage, signOut).keeper;
    next.write({ text: "New" });
    vi.advanceTimersByTime(300);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("New");
  });
});
