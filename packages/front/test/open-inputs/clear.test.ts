import { describe, expect, it } from "vitest";

import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { CONVERSATION_ID, FakeStorage } from "../helpers.ts";

describe("OpenInputs.clear", () => {
  it("forgets the texts that the browser refused, which no input gets then", () => {
    const storage = new FakeStorage();
    storage.isRefusing = true;
    const inputs = new OpenInputs();
    const given: string[] = [];
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    inputs.clear();
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    expect(given).toEqual([]);
  });

  it("keeps the inputs on screen", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    const given: string[] = [];
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    inputs.clear();
    inputs.giveBack(storage, CONVERSATION_ID, { text: "New" }, false);
    expect(given).toEqual(["New"]);
  });
});
