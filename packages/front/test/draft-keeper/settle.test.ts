import { describe, expect, it } from "vitest";

import { clearEveryDraft, readDraft } from "../../src/lib/draft-store.ts";
import { type Draft, EMPTY_DRAFT, putBack } from "../../src/lib/message-draft.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

const REFUSAL = "The agent is offline.";
const SENDING: Draft = { ...EMPTY_DRAFT, text: "New", isSending: true };
const WITH_OLD: Draft = putBack(SENDING, "Old");

describe("DraftKeeper.settle", () => {
  it("keeps only the text taken back once the message is sent", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "New" });
    keeper.saveNow({ text: "Old\n\nNew" });
    const settled = keeper.settle(WITH_OLD, undefined, { model: "opus" });
    expect(settled).toEqual({ ...EMPTY_DRAFT, text: "Old" });
    expect(readDraft(storage, CONVERSATION_ID)).toMatchObject({ text: "Old", model: "opus" });
  });

  it("keeps a text taken back that is the same as the one sent", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.saveNow({ text: "New\n\nNew" });
    keeper.settle(putBack(SENDING, "New"), undefined, {});
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("New");
  });

  it("keeps both texts when the message is refused", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old\n\nNew" });
    const settled = keeper.settle(WITH_OLD, REFUSAL, {});
    expect(settled).toEqual({ ...EMPTY_DRAFT, text: "Old\n\nNew", refusal: REFUSAL });
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old\n\nNew");
  });

  it("leaves no draft of a message sent when nothing was taken back", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "New" });
    keeper.flush();
    expect(keeper.settle(SENDING, undefined, {})).toEqual(EMPTY_DRAFT);
    expect(storage.length).toBe(0);
  });

  it("leaves the text that another tab saved during a send without any text taken back", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    storage.setItem(DRAFT_KEY, savedDraft("Typed elsewhere"));
    keeper.settle(SENDING, REFUSAL, {});
    expect(storage.getItem(DRAFT_KEY)).toBe(savedDraft("Typed elsewhere"));
  });

  it("stores nothing once another tab has signed out during the send", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old\n\nNew" });
    storage.changes.length = 0;
    clearEveryDraft(storage);
    for (const change of storage.changes) {
      keeper.forgetAfterSignOut(change);
    }
    expect(keeper.settle(WITH_OLD, undefined, {}).text).toBe("Old");
    expect(storage.length).toBe(0);
  });
});
