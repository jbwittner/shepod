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

describe("TurnOutbox.lose", () => {
  it("stops nothing, then gives every turn up once after 15 minutes", () => {
    const { outbox, stopped, onGiveUp } = createOutbox();
    outbox.resume([]);
    outbox.open(FIRST.turnId);
    outbox.lose();
    outbox.add(sayText(FIRST, "during the cut"));
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS - 1);
    expect(onGiveUp).not.toHaveBeenCalled();
    expect(outbox.turnsToName()).toEqual([FIRST.turnId]);
    vi.advanceTimersByTime(1);
    expect(onGiveUp).toHaveBeenCalledTimes(1);
    expect(outbox.turnsToName()).toEqual([]);
    expect(stopped).toEqual([]);
  });

  it("counts from the first loss: attempts that fail give no more time", () => {
    const { outbox, onGiveUp } = createOutbox();
    outbox.open(FIRST.turnId);
    outbox.lose();
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS - 1);
    outbox.lose();
    vi.advanceTimersByTime(1);
    expect(onGiveUp).toHaveBeenCalledTimes(1);
  });

  it("gives nothing up when no turn is held", () => {
    const { outbox, onGiveUp } = createOutbox();
    outbox.lose();
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS);
    expect(onGiveUp).not.toHaveBeenCalled();
  });
});
