import type { AgentEvent } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createOutbox, FIRST, numbersOf, OTHER, sayText } from "../../helpers.ts";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Most events of a turn that are sent and not acknowledged. */
const IN_FLIGHT_MAX = 500;

/** Letters of an event close to the longest one. */
const LONG_TEXT_LENGTH = 16_000;

/** Events of this length that fit in the 16 MiB, with their JSON around. */
const LONG_EVENTS_KEPT = 1040;

describe("TurnOutbox.add", () => {
  it("numbers the events of each turn from 1, and sends them at once", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.open(OTHER.turnId);
    outbox.add(sayText(FIRST, "one"));
    outbox.add(sayText(OTHER, "other"));
    outbox.add(sayText(FIRST, "two"));
    expect(sent).toEqual([
      { ...sayText(FIRST, "one"), sequence: 1 },
      { ...sayText(OTHER, "other"), sequence: 1 },
      { ...sayText(FIRST, "two"), sequence: 2 },
    ]);
  });

  it("keeps the events without sending them while the core has welcomed no connection", () => {
    const { outbox, sent } = createOutbox();
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, "one"));
    expect(sent).toEqual([]);
  });

  it("sends 500 events of a turn at most before the core acknowledges some", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.open(OTHER.turnId);
    for (let index = 0; index <= IN_FLIGHT_MAX; index += 1) {
      outbox.add(sayText(FIRST, "a"));
    }
    expect(numbersOf(sent, FIRST).at(-1)).toBe(IN_FLIGHT_MAX);
    outbox.add(sayText(OTHER, "not held up by the other turn"));
    expect(numbersOf(sent, OTHER)).toEqual([1]);
  });

  it("drops an event of a turn it does not hold, such as one that the core gave up", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.add(sayText(FIRST, "late"));
    expect(sent).toEqual([]);
  });

  it("drops an empty piece of text, which the core would never store nor acknowledge", () => {
    const { outbox, sent } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.add(sayText(FIRST, ""));
    outbox.add(sayText(FIRST, "one"));
    expect(sent).toEqual([{ ...sayText(FIRST, "one"), sequence: 1 }]);
  });

  it("ends a turn whose events fill the memory: it is stopped, and the events before stay", () => {
    const { outbox, sent, stopped } = createOutbox();
    outbox.open(FIRST.turnId);
    const text = "a".repeat(LONG_TEXT_LENGTH);
    for (let index = 0; index < LONG_EVENTS_KEPT; index += 1) {
      outbox.add(sayText(FIRST, text));
    }
    expect(stopped).toEqual([]);
    for (let index = 0; index < LONG_EVENTS_KEPT; index += 1) {
      outbox.add(sayText(FIRST, text));
    }
    outbox.add({ ...sayText(FIRST, ""), event: { kind: "stopped" } });
    expect(stopped).toEqual([FIRST.turnId]);

    outbox.resume([]);
    let settled = 0;
    while (sent.length > settled) {
      settled = sent.length;
      outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: settled });
    }
    expect(numbersOf(sent, FIRST)).toEqual(sent.map((_, index) => index + 1));
    expect(sent.length).toBeGreaterThan(LONG_EVENTS_KEPT);
    expect(sent.at(-1)?.event).toEqual({
      kind: "failed",
      message: "The connection to the core was lost for too long, turn stopped.",
    });
    expect(sent.at(-2)?.event).toEqual({ kind: "text_delta", text });
  });

  it("keeps an event without its details rather than let them fill the memory", () => {
    const { outbox, sent, stopped } = createOutbox();
    outbox.open(FIRST.turnId);
    const part = "a".repeat(LONG_TEXT_LENGTH);
    const output = { start: part, omitted: 1, end: part };
    const finished: AgentEvent = { kind: "tool_finished", toolUseId: "t", isError: false };
    for (let index = 0; index < LONG_EVENTS_KEPT; index += 1) {
      outbox.add({ ...sayText(FIRST, ""), event: { ...finished, details: { output } } });
    }
    outbox.add(sayText(FIRST, "the end"));
    expect(stopped).toEqual([]);
    outbox.resume([]);
    // Half of the 16 MiB, in events of a little more than 32,000 bytes.
    const detailed = sent.filter(({ event }) => "details" in event).length;
    expect(detailed).toBeGreaterThan(255);
    expect(detailed).toBeLessThan(262);
    expect(sent[detailed]?.event).toStrictEqual(finished);
  });

  it("frees the memory of what the core acknowledged", () => {
    const { outbox, sent, stopped } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    const text = "a".repeat(LONG_TEXT_LENGTH);
    for (let index = 1; index <= 2 * LONG_EVENTS_KEPT; index += 1) {
      outbox.add(sayText(FIRST, text));
      outbox.acknowledge({ type: "turn_ack", turnId: FIRST.turnId, sequence: index });
    }
    expect(stopped).toEqual([]);
    expect(sent).toHaveLength(2 * LONG_EVENTS_KEPT);
  });
});
