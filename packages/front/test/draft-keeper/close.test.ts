import { describe, expect, it } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, draftKeeperOf, FakeStorage } from "../helpers.ts";

describe("DraftKeeper.close", () => {
  it("saves the text that waits", () => {
    const storage = new FakeStorage();
    const { keeper } = draftKeeperOf(storage);
    keeper.write({ text: "One" });
    keeper.close();
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("One");
  });
});
