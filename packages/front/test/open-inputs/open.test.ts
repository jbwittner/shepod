import { describe, expect, it } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { CONVERSATION_ID, FakeStorage } from "../helpers.ts";

describe("OpenInputs.open", () => {
  it("gives what says that the input left the screen", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    const given: string[] = [];
    const leave = inputs.open(CONVERSATION_ID, (text) => given.push(text));
    leave();
    inputs.giveBack(storage, CONVERSATION_ID, "Old");
    expect(given).toEqual([]);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old");
  });

  it("keeps the input opened since for the same draft when the previous one leaves", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    const given: string[] = [];
    const leave = inputs.open(CONVERSATION_ID, () => given.push("previous input"));
    inputs.open(CONVERSATION_ID, (text) => given.push(text));
    leave();
    inputs.giveBack(storage, CONVERSATION_ID, "Old");
    expect(given).toEqual(["Old"]);
  });
});
