import { describe, expect, it } from "vitest";

import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { forgetEditedTexts } from "../../src/lib/sign-out.ts";
import { CONVERSATION_ID, FakeStorage, SECOND_TURN } from "../helpers.ts";

describe("forgetEditedTexts", () => {
  it("leaves no text to give back, awaited or refused by the browser", () => {
    const storage = new FakeStorage();
    storage.isRefusing = true;
    const cancels = new PendingCancels();
    const inputs = new OpenInputs();
    const given: string[] = [];
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    forgetEditedTexts({ cancels, inputs });
    expect(cancels.confirm(edit)).toBe(false);
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    expect(given).toEqual([]);
  });
});
