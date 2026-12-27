import type { AccountQuota } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { describeQuotas, type QuotaGauge } from "../../src/lib/quotas.ts";
import { quotaOf } from "../helpers.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A Wednesday, at noon where the tests run. */
const NOW = new Date(2027, 0, 6, 12).getTime();

/** The only gauge of a window with these fields, read just now unless they say otherwise. */
function gaugeOf(fields: Partial<AccountQuota["windows"][number]>): QuotaGauge | undefined {
  const window = { minutes: 300, usedPercent: 42, readAt: isoAfter(0), ...fields };
  return describeQuotas([quotaOf({ windows: [window] })], NOW)[0];
}

/** The date this long after now. */
function isoAfter(delayMs: number): string {
  return new Date(NOW + delayMs).toISOString();
}

describe("describeQuotas", () => {
  it.each([
    [90, "Claude · 90 min"],
    [300, "Claude · 5 h"],
    [1_440, "Claude · 1 day"],
    [4_320, "Claude · 3 days"],
    [10_080, "Claude · week"],
  ])("names a window of %d minutes %s", (minutes, label) => {
    expect(gaugeOf({ minutes })?.label).toBe(label);
  });

  it("shows a whole percentage, and says that it is high from 80, as shown", () => {
    expect(gaugeOf({ usedPercent: 79.4 })).toMatchObject({ percent: 79, isHigh: false });
    expect(gaugeOf({ usedPercent: 79.5 })).toMatchObject({ percent: 80, isHigh: true });
    expect(gaugeOf({ usedPercent: 0 })).toMatchObject({ percent: 0, isHigh: false });
  });

  it.each([
    [20_000, "resets in 1 min"],
    [45 * MINUTE_MS, "resets in 45 min"],
    [2 * HOUR_MS, "resets in 2 h"],
    [2 * HOUR_MS + 4 * MINUTE_MS, "resets in 2 h 04"],
    [2 * HOUR_MS + 14 * MINUTE_MS, "resets in 2 h 14"],
    [5 * DAY_MS, "resets Monday"],
    // The same day of the week as today, a week later.
    [7 * DAY_MS - HOUR_MS, "resets Jan 13"],
    [8 * DAY_MS, "resets Jan 14"],
  ])("says when a window that has %d ms left starts again: %s", (delayMs, note) => {
    expect(gaugeOf({ resetsAt: isoAfter(delayMs) })?.note).toBe(note);
  });

  it("says nothing of an unknown reset time", () => {
    expect(gaugeOf({})?.note).toBe("");
  });

  it("gives no percentage any more from the reset time", () => {
    expect(gaugeOf({ usedPercent: 95, resetsAt: isoAfter(0) })).toMatchObject({
      percent: undefined,
      isHigh: false,
      note: "reset since the last reading",
    });
  });

  it.each([
    [-15 * MINUTE_MS, ""],
    [-16 * MINUTE_MS, "seen 16 min ago"],
    [-3 * HOUR_MS, "seen 3 h ago"],
    [-DAY_MS, "seen 1 day ago"],
    [-2 * DAY_MS, "seen 2 days ago"],
    // The clock of the browser is behind the core's.
    [HOUR_MS, ""],
  ])("says the age of a reading of %d ms: %s", (delayMs, note) => {
    expect(gaugeOf({ minutes: 10_080, readAt: isoAfter(delayMs) })?.note).toBe(note);
  });

  it("gives no percentage any more to a reading older than its window, without a reset time", () => {
    expect(gaugeOf({ readAt: isoAfter(-299 * MINUTE_MS) })?.percent).toBe(42);
    expect(gaugeOf({ readAt: isoAfter(-300 * MINUTE_MS) })).toMatchObject({
      percent: undefined,
      note: "reset since the last reading · seen 5 h ago",
    });
  });

  it("puts the reset time before the age", () => {
    const window = { resetsAt: isoAfter(HOUR_MS), readAt: isoAfter(-HOUR_MS) };
    expect(gaugeOf(window)?.note).toBe("resets in 1 h · seen 1 h ago");
  });

  it("names the agents of the accounts of one provider only when there are several", () => {
    const gauges = describeQuotas(
      [
        quotaOf({ agents: ["one", "two"] }),
        quotaOf({ agents: ["three"] }),
        quotaOf({ provider: "codex", agents: ["four"] }),
      ],
      NOW,
    );

    expect(gauges.map(({ label, agents }) => [label, agents])).toEqual([
      ["Claude · 5 h", "one, two"],
      ["Claude · 5 h", "three"],
      ["Codex · 5 h", undefined],
    ]);
    expect(new Set(gauges.map(({ key }) => key)).size).toBe(3);
  });
});
