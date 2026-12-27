import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { CONVERSATION_ID, eventOf, FIRST_TURN, SECOND_TURN, stoppedMessage } from "../helpers.ts";

const MESSAGE = eventOf(3, { kind: "user_message", turnId: SECOND_TURN, text: "Then dry it" });
const STARTED = eventOf(4, { kind: "turn_started", turnId: SECOND_TURN });
const CANCELLED = eventOf(5, { kind: "turn_cancelled", turnId: SECOND_TURN });

describe("PendingCancels.receive", () => {
  it("wants the text once, even when the message itself is replayed before", () => {
    const cancels = new PendingCancels();
    cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    expect(cancels.receive(MESSAGE)).toBe(false);
    expect(cancels.receive(CANCELLED)).toBe(true);
    expect(cancels.receive(CANCELLED)).toBe(false);
  });

  it("wants nothing for a removal, nor for a message that this tab did not ask to cancel", () => {
    const cancels = new PendingCancels();
    expect(cancels.receive(CANCELLED)).toBe(false);
    cancels.ask(CONVERSATION_ID, SECOND_TURN, false);
    expect(cancels.receive(CANCELLED)).toBe(false);
  });

  it("wants nothing when a stop that this tab did not ask cancelled the message", () => {
    const cancels = new PendingCancels();
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "unclear");
    const stopped = { kind: "turn_cancelled", turnId: SECOND_TURN, stopOf: FIRST_TURN } as const;
    expect(cancels.receive(eventOf(5, stopped))).toBe(false);
    expect(cancels.receive(CANCELLED)).toBe(false);
  });

  it("wants the text of an edited message once when this tab's stop cancels it first", () => {
    const cancels = new PendingCancels();
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.askStop(FIRST_TURN, 3);
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(true);
    expect(cancels.confirm(edit)).toBe(false);
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(false);
  });

  it("wants nothing of a removed message that this tab's stop cancels first, even replayed", () => {
    const cancels = new PendingCancels();
    cancels.ask(CONVERSATION_ID, SECOND_TURN, false);
    cancels.askStop(FIRST_TURN, 3);
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(false);
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(false);
  });

  it("wants nothing of a stop once its turn has ended", () => {
    const cancels = new PendingCancels();
    cancels.askStop(FIRST_TURN, 3);
    cancels.receive(eventOf(4, { kind: "turn_stopped", turnId: FIRST_TURN }));
    expect(cancels.receive(stoppedMessage(5, SECOND_TURN))).toBe(false);
  });

  it("forgets the wish that a failure left when the turn starts", () => {
    const cancels = new PendingCancels();
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "unclear");
    cancels.receive(STARTED);
    expect(cancels.receive(CANCELLED)).toBe(false);
  });

  it("lets the answer on its way decide when the turn starts: the core may queue it again", () => {
    const cancels = new PendingCancels();
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.receive(STARTED);
    expect(cancels.confirm(edit)).toBe(true);
  });
});
