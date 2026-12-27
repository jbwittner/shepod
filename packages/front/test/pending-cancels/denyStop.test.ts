import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { FIRST_TURN, SECOND_TURN, stoppedMessage } from "../helpers.ts";

describe("PendingCancels.denyStop", () => {
  it("wants no text any more: the turn may be stopped later, by another tab", () => {
    const cancels = new PendingCancels();
    cancels.denyStop(cancels.askStop(FIRST_TURN, 3));
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(false);
  });

  it("does not touch a stop asked again since", () => {
    const cancels = new PendingCancels();
    const before = cancels.askStop(FIRST_TURN, 3);
    cancels.askStop(FIRST_TURN, 3);
    cancels.denyStop(before);
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(true);
  });

  it("keeps the wish of an earlier stop, which nothing says that the core did not take", () => {
    const cancels = new PendingCancels();
    cancels.askStop(FIRST_TURN, 3);
    cancels.denyStop(cancels.askStop(FIRST_TURN, 3));
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(true);
  });

  it("wants no text once each of the stops is denied, in any order", () => {
    const cancels = new PendingCancels();
    const before = cancels.askStop(FIRST_TURN, 3);
    cancels.denyStop(cancels.askStop(FIRST_TURN, 3));
    cancels.denyStop(before);
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(false);
  });
});
