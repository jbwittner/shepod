import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { CONVERSATION_ID, eventOf, SECOND_TURN } from "../helpers.ts";

describe("PendingCancels.clear", () => {
  it("wants no text any more, neither for the answer on its way nor for the event", () => {
    const cancels = new PendingCancels();
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.clear();
    expect(cancels.awaited(CONVERSATION_ID)).toEqual([]);
    expect(cancels.confirm(edit)).toBe(false);
    const cancelled = eventOf(4, { kind: "turn_cancelled", turnId: SECOND_TURN });
    expect(cancels.receive(cancelled)).toBe(false);
  });
});
