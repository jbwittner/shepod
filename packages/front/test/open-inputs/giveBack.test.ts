import { describe, expect, it } from "vitest";

import { readDraft } from "../../src/lib/draft-store.ts";
import { OpenInputs } from "../../src/lib/open-inputs.ts";
import {
  CONVERSATION_ID,
  DRAFT_KEY,
  FakeStorage,
  OTHER_CONVERSATION_ID,
  savedDraft,
} from "../helpers.ts";

describe("OpenInputs.giveBack", () => {
  it("gives the text to the input on screen, which saves it itself", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    const given: string[] = [];
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    expect(given).toEqual(["Old"]);
    expect(storage.length).toBe(0);
  });

  it("puts the text in the draft of a conversation that was left, not in the input of another", () => {
    const storage = new FakeStorage();
    const inputs = new OpenInputs();
    const given: string[] = [];
    inputs.open(OTHER_CONVERSATION_ID, (message) => given.push(message.text));
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    expect(readDraft(storage, CONVERSATION_ID)?.text).toBe("Old");
    expect(given).toEqual([]);
  });

  it("does not throw when the browser refuses", () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, savedDraft("New"));
    storage.isBlocked = true;
    expect(() => {
      new OpenInputs().giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    }).not.toThrow();
  });

  it("keeps the texts that the browser refused for the next input of that conversation, once", () => {
    const storage = new FakeStorage();
    storage.isRefusing = true;
    const inputs = new OpenInputs();
    const given: string[] = [];
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Second" }, false);
    inputs.giveBack(storage, CONVERSATION_ID, { text: "First" }, false);
    inputs.open(OTHER_CONVERSATION_ID, () => given.push("other conversation"));
    const leave = inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    leave();
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    expect(given).toEqual(["First\n\nSecond"]);
  });

  it("tells the input on screen whether a stop gave the text", () => {
    const inputs = new OpenInputs();
    const seen: boolean[] = [];
    inputs.open(CONVERSATION_ID, (_message, isFromStop) => seen.push(isFromStop));
    inputs.giveBack(new FakeStorage(), CONVERSATION_ID, { text: "Old" }, true);
    inputs.giveBack(new FakeStorage(), CONVERSATION_ID, { text: "Older" }, false);
    expect(seen).toEqual([true, false]);
  });
});
