import { describe, expect, it } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY, draftKeeperOf, FakeStorage, savedDraft } from "../helpers.ts";

describe("DraftKeeper.close", () => {
  it("saves the text that waits", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.close();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One");
  });

  it("leaves the text of another input alone from then on", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.close();
    storage.setItem(DRAFT_KEY, savedDraft("Written since"));
    keeper.saveNow({ text: "Two" });
    keeper.close();
    expect(storage.getItem(DRAFT_KEY)).toBe(savedDraft("Written since"));
  });
});
