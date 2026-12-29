import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { CONVERSATION_ID, SECOND_TURN } from "../helpers.ts";

describe("PendingCancels.ask", () => {
  it("refuses a second cancel of a message while the answer is awaited, whatever it is for", () => {
    const cancels = new PendingCancels();
    expect(cancels.ask(CONVERSATION_ID, SECOND_TURN, true)).toBeDefined();
    expect(cancels.ask(CONVERSATION_ID, SECOND_TURN, false)).toBeUndefined();
    expect(cancels.ask(CONVERSATION_ID, SECOND_TURN, true)).toBeUndefined();
  });

  it("takes another one after an unclear failure, and the last one says if the text is wanted", () => {
    const cancels = new PendingCancels();
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.refuse(edit, "unclear");
    const removal = cancels.ask(CONVERSATION_ID, SECOND_TURN, false);
    expect(removal).toBeDefined();
    expect(cancels.confirm(removal)).toBe(false);
  });
});
