import { describe, expect, it } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { CONVERSATION_ID, FakeStorage, OTHER_CONVERSATION_ID } from "../helpers.ts";

describe("OpenInputs.signOut", () => {
  it("leaves nothing in the storage for a text that comes back later", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    inputs.signOut();
    inputs.giveBack(storage, CONVERSATION_ID, "Old");
    expect(storage.length).toBe(0);
  });

  it("lasts until an input is on screen again", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    inputs.signOut();
    inputs.open(OTHER_CONVERSATION_ID, () => undefined);
    inputs.giveBack(storage, CONVERSATION_ID, "Old");
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old");
  });
});
