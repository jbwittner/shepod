import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { FIRST_TURN, SECOND_TURN, stoppedMessage, THIRD_TURN } from "../helpers.ts";

describe("PendingCancels.askStop", () => {
  it("wants the text of every message that this stop cancels", () => {
    const cancels = new PendingCancels();
    cancels.askStop(FIRST_TURN, 4);
    expect(cancels.receive(stoppedMessage(5, THIRD_TURN))).toBe(true);
    expect(cancels.receive(stoppedMessage(6, SECOND_TURN))).toBe(true);
  });

  it("wants nothing of what the page had received before: another tab had stopped the turn", () => {
    const cancels = new PendingCancels();
    cancels.askStop(FIRST_TURN, 5);
    expect(cancels.receive(stoppedMessage(5, THIRD_TURN))).toBe(false);
    expect(cancels.receive(stoppedMessage(6, SECOND_TURN))).toBe(true);
  });

  it("gives nothing twice when the stop is asked again from a page that replays the events", () => {
    const cancels = new PendingCancels();
    cancels.askStop(FIRST_TURN, 4);
    cancels.receive(stoppedMessage(5, THIRD_TURN));
    cancels.askStop(FIRST_TURN, 2);
    expect(cancels.receive(stoppedMessage(5, THIRD_TURN))).toBe(false);
    expect(cancels.receive(stoppedMessage(6, SECOND_TURN))).toBe(true);
  });
});
