import { describe, expect, it } from "vitest";

import { clearEveryDraft, readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.saveNow", () => {
  it("saves at once, in place of what waited", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "New" });
    keeper.saveNow({ text: "Old\n\nNew", model: "opus" });
    expect(readDraft(storage, CONVERSATION_ID)).toMatchObject({
      text: "Old\n\nNew",
      model: "opus",
    });
    expect(storage.changes).toHaveLength(1);
  });

  it("says that the save was refused", () => {
    const storage = new FakeStorage();
    storage.isRefusing = true;
    const { keeper, refusals } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old" });
    expect(refusals).toEqual([true]);
  });

  it("leaves only the text taken back once the other one is sent", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "New" });
    keeper.saveNow({ text: "Old\n\nNew" });
    keeper.settleSent({ text: "New" });
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old\n\nNew");
    keeper.saveNow({ text: "Old" });
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old");
  });

  it("still replaces its own last text once closed", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old\n\nNew" });
    keeper.close();
    keeper.saveNow({ text: "Old" });
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old");
  });

  it("leaves a text saved by another input alone once closed", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old\n\nNew" });
    keeper.close();
    storage.setItem(DRAFT_KEY, savedDraft("Written since"));
    keeper.saveNow({ text: "Old" });
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Written since");
  });

  it("brings nothing back once closed and signed out", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.saveNow({ text: "Old\n\nNew" });
    keeper.close();
    clearEveryDraft(storage);
    keeper.saveNow({ text: "Old" });
    expect(storage.length).toBe(0);
  });
});
