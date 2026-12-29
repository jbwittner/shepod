import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { CONVERSATION_ID, FIRST_TURN, OTHER_CONVERSATION_ID, SECOND_TURN } from "../helpers.ts";

describe("PendingCancels.awaited", () => {
  it("lists the cancels of this conversation only, and what each one is for", () => {
    const cancels = new PendingCancels();
    cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.ask(OTHER_CONVERSATION_ID, FIRST_TURN, false);
    expect(cancels.awaited(CONVERSATION_ID)).toEqual([{ turnId: SECOND_TURN, isEdit: true }]);
    expect(cancels.awaited(OTHER_CONVERSATION_ID)).toEqual([{ turnId: FIRST_TURN, isEdit: false }]);
  });
});
