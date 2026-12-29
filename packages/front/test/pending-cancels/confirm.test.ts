import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { CONVERSATION_ID, eventOf, SECOND_TURN } from "../helpers.ts";

const CANCELLED = eventOf(4, { kind: "turn_cancelled", turnId: SECOND_TURN });

describe("PendingCancels.confirm", () => {
  it("wants the text of an edit once, and none for a removal", () => {
    const cancels = new PendingCancels();
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    expect(cancels.confirm(edit)).toBe(true);
    expect(cancels.receive(CANCELLED)).toBe(false);
    const removal = cancels.ask(CONVERSATION_ID, SECOND_TURN, false);
    expect(cancels.confirm(removal)).toBe(false);
  });

  it("wants nothing when the event came first", () => {
    const cancels = new PendingCancels();
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    expect(cancels.receive(CANCELLED)).toBe(true);
    expect(cancels.confirm(edit)).toBe(false);
  });

  it("keeps the buttons busy until the event, so that no second click is refused", () => {
    const cancels = new PendingCancels();
    cancels.confirm(cancels.ask(CONVERSATION_ID, SECOND_TURN, true));
    expect(cancels.ask(CONVERSATION_ID, SECOND_TURN, true)).toBeUndefined();
    cancels.receive(CANCELLED);
    expect(cancels.awaited(CONVERSATION_ID)).toEqual([]);
  });
});
