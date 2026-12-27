import type { QuotaWindow } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { readClaudeWindows } from "../../../src/drivers/claude-quotas.ts";
import { claudeMessage, MESSAGE_START, readRecording } from "../../helpers.ts";

/** What is read in a rate_limit_event with this information. */
function read(info: unknown): QuotaWindow[] {
  return readClaudeWindows(claudeMessage({ type: "rate_limit_event", rate_limit_info: info }));
}

describe("readClaudeWindows", () => {
  it("reads both windows, whose shares go from 0 to 1", () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    const windows = read({
      status: "allowed",
      rateLimitType: "five_hour",
      resetsAt,
      unifiedWindows: {
        five_hour: { utilization: 0.42, resetsAt, status: "allowed" },
        seven_day: { utilization: 0.18, resetsAt: resetsAt + 1, status: "allowed" },
      },
    });

    expect(windows).toEqual([
      { minutes: 300, usedPercent: 42, resetsAt: new Date(resetsAt * 1000).toISOString() },
      {
        minutes: 10_080,
        usedPercent: 18,
        resetsAt: new Date(resetsAt * 1000 + 1000).toISOString(),
      },
    ]);
  });

  it("shows a use above the limit as all of it", () => {
    expect(read({ unifiedWindows: { five_hour: { utilization: 1.07 } } })).toEqual([
      { minutes: 300, usedPercent: 100 },
    ]);
  });

  it("keeps the good window next to one that cannot be read, and ignores an unknown one", () => {
    const windows = read({
      unifiedWindows: {
        five_hour: null,
        seven_day: { utilization: 0.18, resetsAt: null },
        seven_day_overage_included: { utilization: 0.9 },
      },
    });

    expect(windows).toEqual([{ minutes: 10_080, usedPercent: 18 }]);
  });

  it("reads the documented fields when the windows are absent", () => {
    expect(read({ rateLimitType: "five_hour", utilization: 0.42 })).toEqual([
      { minutes: 300, usedPercent: 42 },
    ]);
  });

  it("does not take the quota of one model for the general one", () => {
    expect(read({ rateLimitType: "seven_day_opus", utilization: 0.42 })).toEqual([]);
  });

  it("gives nothing for what it cannot read, nor for another message", () => {
    expect(read(undefined)).toEqual([]);
    expect(read({ rateLimitType: "five_hour" })).toEqual([]);
    expect(read({ unifiedWindows: "none" })).toEqual([]);
    expect(readClaudeWindows(MESSAGE_START)).toEqual([]);
  });

  it("reads what the real Claude Code sent, whose values were replaced", () => {
    const windows = readRecording("text").flatMap((message) => readClaudeWindows(message));

    expect(windows).toEqual([
      { minutes: 300, usedPercent: 50 },
      { minutes: 10_080, usedPercent: 50 },
    ]);
  });
});
