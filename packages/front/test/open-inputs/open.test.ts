import { describe, expect, it } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { CONVERSATION_ID, FakeStorage, OTHER_CONVERSATION_ID } from "../helpers.ts";

describe("OpenInputs.open", () => {
  it("gives what says that the input left the screen", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    const given: string[] = [];
    const leave = inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    leave();
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    expect(given).toEqual([]);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old");
  });

  it("keeps the input opened since for the same draft when the previous one leaves", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    const given: string[] = [];
    const leave = inputs.open(CONVERSATION_ID, () => given.push("previous input"));
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    leave();
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    expect(given).toEqual(["Old"]);
  });

  it("gives at once the text that the browser refused to store while the conversation was left", () => {
    const storage = new FakeStorage();
    storage.isRefusing = true;
    const inputs = new OpenInputs();
    const given: string[] = [];
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    inputs.open(OTHER_CONVERSATION_ID, () => given.push("other conversation"));
    expect(given).toEqual([]);
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    expect(given).toEqual(["Old"]);
  });
});
