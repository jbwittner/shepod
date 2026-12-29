import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { EMPTY_DRAFT } from "../../src/lib/message-draft.ts";
import {
  attachmentOf,
  CONVERSATION_ID,
  DRAFT_KEY,
  draftKeeperOf,
  FakeStorage,
  savedDraft,
} from "../helpers.ts";

describe("DraftKeeper.follow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes the text of another tab when its own is the last one saved", () => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    for (const text of ["Two", "Three"]) {
      storage.setItem(DRAFT_KEY, savedDraft(text));
      keeper.follow({ key: DRAFT_KEY, newValue: savedDraft(text) });
    }
    expect(followed).toEqual(["Two", "Three"]);
  });

  it.each([
    ["sent", "One", undefined],
    ["erased", undefined, ""],
  ])("empties the text that another tab %s", (_case, sent, written) => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("One"));
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.open();
    const other = draftKeeperOf(storage).keeper;
    other.open();
    storage.changes.length = 0;
    if (sent !== undefined) {
      other.settleSent({ text: sent });
    }
    if (written !== undefined) {
      other.write({ text: written });
      other.flush();
    }
    for (const change of storage.changes) {
      keeper.follow(change);
    }
    expect(followed).toEqual([""]);
  });

  it.each([
    ["the entry was removed to make room", DRAFT_KEY],
    ["the whole storage was cleared", null],
  ])("keeps the text on the screen, and writes nothing, when %s", (_case, key) => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("One"));
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.open();
    storage.removeItem(DRAFT_KEY);
    keeper.follow({ key, newValue: null });
    vi.advanceTimersByTime(300);
    keeper.flush();
    expect(followed).toEqual([]);
    expect(storage.length).toBe(0);
  });

  it.each([
    ["a text", savedDraft("Two")],
    ["a removal", savedDraft("")],
  ])("ignores %s announced late, after its own newer save", (_case, newValue) => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    keeper.follow({ key: DRAFT_KEY, newValue });
    expect(followed).toEqual([]);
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
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.follow({ key: "shepod.draft.new", newValue: savedDraft("Two") });
    expect(followed).toEqual([]);
  });

  it("keeps a text taken back whatever another tab saves, sends or erases, and leaves that one stored", () => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    const other = draftKeeperOf(storage).keeper;
    keeper.saveNow({ text: "Old" });
    storage.changes.length = 0;
    other.write({ text: "Typed elsewhere" });
    other.flush();
    keeper.follow(storage.changes[0] ?? { key: null, newValue: null });
    vi.advanceTimersByTime(300);
    keeper.close();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Typed elsewhere");
    storage.changes.length = 0;
    other.settleSent({ text: "Typed elsewhere" });
    for (const change of storage.changes) {
      keeper.follow(change);
    }
    expect(followed).toEqual([]);
  });

  it("follows the other tabs again once the text taken back is emptied", () => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old" });
    keeper.write({ text: "" });
    keeper.flush();
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    expect(followed).toEqual(["Two"]);
  });

  it.each([
    ["sent", undefined, ["Two"]],
    ["refused", "The agent is offline.", []],
  ])("after the text taken back is %s, follows %j", (_case, refusal, texts) => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old" });
    keeper.settle({ ...EMPTY_DRAFT, text: "Old", isSending: true }, refusal, {});
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    expect(followed).toEqual(texts);
  });

  it("keeps a text taken back during a send, once that message is sent", () => {
    const storage = new FakeStorage();
    const { keeper, followed } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old\n\nNew" });
    const sending = { ...EMPTY_DRAFT, text: "New", isSending: true, takenBack: { text: "Old" } };
    keeper.settle(sending, undefined, {});
    storage.setItem(DRAFT_KEY, savedDraft("Two"));
    keeper.follow({ key: DRAFT_KEY, newValue: savedDraft("Two") });
    expect(followed).toEqual([]);
  });

  it("takes the files that another tab attached to the same text", () => {
    const storage = new FakeStorage();
    const { keeper, followedFiles } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.flush();
    const attachments = [attachmentOf()];
    const newValue = JSON.stringify({ text: "One", attachments, savedAt: 1 });
    storage.setItem(DRAFT_KEY, newValue);
    keeper.follow({ key: DRAFT_KEY, newValue });
    expect(followedFiles).toEqual([attachments]);
  });
});
