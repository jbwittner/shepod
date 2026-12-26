import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createOutbox, FIRST, numbersOf, OTHER, sayText } from "../../helpers.ts";

/** How long a turn waits for the core. */
const RESUME_TIMEOUT_MS = 15 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TurnOutbox.resume", () => {
  it("sends again what follows the core's last number, then what came during the cut", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, "one"));
    outbox.add(sayText(FIRST, "two"));
    outbox.lose();
    outbox.add(sayText(FIRST, "three"));
    expect(numbersOf(sent, FIRST)).toEqual([1, 2]);
    outbox.turnsToName();
    expect(outbox.resume([{ turnId: FIRST.turnId, sequence: 1 }])).toBe(true);
    expect(numbersOf(sent, FIRST)).toEqual([1, 2, 2, 3]);
    outbox.add(sayText(FIRST, "four"));
    expect(numbersOf(sent, FIRST)).toEqual([1, 2, 2, 3, 4]);
  });

  it("stops and forgets a turn that it named and that the core gave up", () => {
    const { outbox, sent, stopped } = createOutbox();
    outbox.open(FIRST.turnId);
    outbox.open(OTHER.turnId);
    outbox.add(sayText(FIRST, "one"));
    outbox.turnsToName();
    outbox.resume([{ turnId: OTHER.turnId, sequence: 0 }]);
    expect(stopped).toEqual([FIRST.turnId]);
    expect(outbox.turnsToName()).toEqual([OTHER.turnId]);
    outbox.add(sayText(FIRST, "late"));
    expect(sent).toEqual([]);
  });

  it("goes on with a turn that it could not name, for lack of room", () => {
    const { outbox, sent, stopped } = createOutbox();
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, "one"));
    const others = Array.from({ length: 1_000 }, () => randomUUID());
    for (const turnId of others) {
      outbox.open(turnId);
    }
    expect(outbox.turnsToName()).toEqual(others);
    outbox.resume(others.map((turnId) => ({ turnId, sequence: 0 })));
    expect(stopped).toEqual([]);
    expect(numbersOf(sent, FIRST)).toEqual([1]);
  });

  it("answers false when the core goes on with a turn that is not held", () => {
    const { outbox } = createOutbox();
    expect(outbox.resume([{ turnId: FIRST.turnId, sequence: 0 }])).toBe(false);
  });

  it("forgets a turn whose final event the core had stored", () => {
    const { outbox } = createOutbox();
    outbox.open(FIRST.turnId);
    outbox.add({ ...sayText(FIRST, ""), event: { kind: "completed" } });
    outbox.turnsToName();
    outbox.resume([{ turnId: FIRST.turnId, sequence: 1 }]);
    expect(outbox.turnsToName()).toEqual([]);
  });

  it("cancels the 15 minutes of the last cut", () => {
    const { outbox, onGiveUp } = createOutbox();
    outbox.open(FIRST.turnId);
    outbox.lose();
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS - 1);
    outbox.turnsToName();
    outbox.resume([{ turnId: FIRST.turnId, sequence: 0 }]);
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS);
    expect(onGiveUp).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
