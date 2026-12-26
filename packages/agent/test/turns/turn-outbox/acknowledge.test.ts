import { describe, expect, it } from "vitest";

import { createOutbox, FIRST, numbersOf, OTHER, sayText } from "../../helpers.ts";

describe("TurnOutbox.acknowledge", () => {
  it("makes room for the events that wait", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    for (let index = 0; index < 600; index += 1) {
      outbox.add(sayText(FIRST, "a"));
    }
    outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: 30 });
    expect(numbersOf(sent, FIRST)).toEqual(Array.from({ length: 530 }, (_, index) => index + 1));
  });

  it("forgets the turn once its final event is acknowledged, and not before", () => {
    const { outbox } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, "one"));
    outbox.add({ ...sayText(FIRST, ""), event: { kind: "completed" } });
    outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: 1 });
    expect(outbox.turnsToName()).toEqual([FIRST.turnId]);
    outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: 2 });
    expect(outbox.turnsToName()).toEqual([]);
  });

  it("keeps a turn that runs, even when all its events are acknowledged", () => {
    const { outbox } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, "one"));
    outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: 1 });
    expect(outbox.turnsToName()).toEqual([FIRST.turnId]);
  });

  it("ignores an old number, one never sent, and an unknown turn", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, "one"));
    outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: 9 });
    outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: 1 });
    outbox.acknowledge({ type: "turn_ack", turnId: OTHER.turnId, sequence: 1 });
    outbox.add(sayText(FIRST, "two"));
    expect(numbersOf(sent, FIRST)).toEqual([1, 2]);
  });
});
