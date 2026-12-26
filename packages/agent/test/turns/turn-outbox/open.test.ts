import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createOutbox, FIRST, sayText } from "../../helpers.ts";

/** How long a turn waits for the core. */
const RESUME_TIMEOUT_MS = 15 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TurnOutbox.open", () => {
  it("holds a new turn before its first event, so that the core knows it was received", () => {
    const { outbox } = createOutbox();
    expect(outbox.open(FIRST.turnId)).toBe(true);
    expect(outbox.turnsToName()).toEqual([FIRST.turnId]);
  });

  it("refuses a turn it holds already, whose events go on", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, "one"));
    expect(outbox.open(FIRST.turnId)).toBe(false);
    outbox.add(sayText(FIRST, "two"));
    expect(sent.map((event) => event.sequence)).toEqual([1, 2]);
  });

  it("never runs again a turn that it gave up: its commands may have changed something", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.lose();
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS);
    outbox.resume([]);
    expect(outbox.open(FIRST.turnId)).toBe(false);
    expect(sent).toEqual([
      {
        type: "turn_event",
        turnId: FIRST.turnId,
        sequence: 1,
        event: {
          kind: "failed",
          message: "The connection to the core was lost for too long, turn stopped.",
        },
      },
    ]);
  });
});
