import { describe, expect, it } from "vitest";

import {
  AgentMessageSchema,
  QUOTA_WINDOW_MINUTES_MAX,
  QUOTA_WINDOWS_MAX,
  type QuotaUpdate,
  QuotaUpdateSchema,
  type QuotaWindow,
} from "../../../src/index.ts";

const fiveHours: QuotaWindow = {
  minutes: 300,
  usedPercent: 42,
  resetsAt: "2026-12-27T15:00:00.000Z",
};

const update: QuotaUpdate = {
  type: "quota_update",
  account: "a".repeat(64),
  windows: [fiveHours, { minutes: 10_080, usedPercent: 18.5 }],
};

/** Tells whether the schema accepts the valid update with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return QuotaUpdateSchema.safeParse({ ...update, ...changes }).success;
}

/** Tells whether the schema accepts a window with these fields changed. */
function isWindowAccepted(changes: Record<string, unknown>): boolean {
  return isAccepted({ windows: [{ ...fiveHours, ...changes }] });
}

describe("QuotaUpdateSchema", () => {
  it("accepts windows with and without a reset time", () => {
    expect(QuotaUpdateSchema.parse(update)).toEqual(update);
  });

  it("is one of the messages of an agent", () => {
    expect(AgentMessageSchema.parse(update)).toEqual(update);
  });

  it("accepts a share from 0 to 100 only", () => {
    expect(isWindowAccepted({ usedPercent: 0 })).toBe(true);
    expect(isWindowAccepted({ usedPercent: 100 })).toBe(true);
    expect(isWindowAccepted({ usedPercent: -1 })).toBe(false);
    expect(isWindowAccepted({ usedPercent: 101 })).toBe(false);
  });

  it("accepts a length from one minute to 366 days only", () => {
    expect(QUOTA_WINDOW_MINUTES_MAX).toBe(527_040);
    expect(isWindowAccepted({ minutes: 1 })).toBe(true);
    expect(isWindowAccepted({ minutes: QUOTA_WINDOW_MINUTES_MAX })).toBe(true);
    expect(isWindowAccepted({ minutes: 0 })).toBe(false);
    expect(isWindowAccepted({ minutes: 1.5 })).toBe(false);
    expect(isWindowAccepted({ minutes: QUOTA_WINDOW_MINUTES_MAX + 1 })).toBe(false);
  });

  it("refuses a reset time that is not a date", () => {
    expect(isWindowAccepted({ resetsAt: 1_798_383_545 })).toBe(false);
  });

  it("bounds the number of windows", () => {
    expect(QUOTA_WINDOWS_MAX).toBe(8);
    expect(isAccepted({ windows: [] })).toBe(false);
    expect(isAccepted({ windows: Array(QUOTA_WINDOWS_MAX).fill(fiveHours) })).toBe(true);
    expect(isAccepted({ windows: Array(QUOTA_WINDOWS_MAX + 1).fill(fiveHours) })).toBe(false);
  });

  it("refuses an account that is not a fingerprint", () => {
    expect(isAccepted({ account: "a".repeat(63) })).toBe(false);
    expect(isAccepted({ account: "someone@example.com" })).toBe(false);
  });

  it("refuses an unknown field", () => {
    expect(isAccepted({ token: "a" })).toBe(false);
    expect(isWindowAccepted({ name: "a" })).toBe(false);
  });
});
