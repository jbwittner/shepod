import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { CONVERSATION_ID, eventOf, FIRST_TURN, SECOND_TURN, stoppedMessage } from "../helpers.ts";

const CANCELLED = eventOf(4, { kind: "turn_cancelled", turnId: SECOND_TURN });

describe("PendingCancels.refuse", () => {
  it("keeps the wish after an unclear failure, and frees the buttons", () => {
    const cancels = new PendingCancels();
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "unclear");
    expect(cancels.awaited(CONVERSATION_ID)).toEqual([]);
    expect(cancels.receive(CANCELLED)).toBe(true);
  });

  it("keeps the wish when the message no longer waits after an unclear failure", () => {
    const cancels = new PendingCancels();
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "unclear");
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "not_waiting");
    expect(cancels.receive(CANCELLED)).toBe(true);
  });

  it("forgets the wish when the message no longer waits, or when the core denies the request", () => {
    const cancels = new PendingCancels();
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "not_waiting");
    expect(cancels.receive(CANCELLED)).toBe(false);
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "unclear");
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "denied");
    expect(cancels.receive(CANCELLED)).toBe(false);
  });

  it("remembers a removal that the stop of this tab overtook, whose event comes last", () => {
    const cancels = new PendingCancels();
    const removal = cancels.ask(CONVERSATION_ID, SECOND_TURN, false);
    cancels.askStop(FIRST_TURN, 3);
    cancels.refuse(removal, "not_waiting");
    expect(cancels.awaited(CONVERSATION_ID)).toEqual([]);
    expect(cancels.receive(stoppedMessage(4, SECOND_TURN))).toBe(false);
  });

  it("does not take a refused removal for an unclear one when an edit follows", () => {
    const cancels = new PendingCancels();
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, false), "not_waiting");
    cancels.refuse(cancels.ask(CONVERSATION_ID, SECOND_TURN, true), "not_waiting");
    expect(cancels.receive(CANCELLED)).toBe(false);
  });

  it("does not touch a cancel asked again since a sign-out", () => {
    const cancels = new PendingCancels();
    const before = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.clear();
    cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.refuse(before, "denied");
    expect(cancels.receive(CANCELLED)).toBe(true);
  });
});
