import { describe, expect, it } from "vitest";

import {
  isSupportedProtocolVersion,
  PROTOCOL_VERSION,
  TURNS_PROTOCOL_VERSION,
} from "../../../src/index.ts";

describe("isSupportedProtocolVersion", () => {
  it("accepts the current and the previous version only", () => {
    expect(isSupportedProtocolVersion(PROTOCOL_VERSION)).toBe(true);
    expect(isSupportedProtocolVersion(PROTOCOL_VERSION - 1)).toBe(true);
    expect(isSupportedProtocolVersion(PROTOCOL_VERSION + 1)).toBe(false);
    expect(isSupportedProtocolVersion(PROTOCOL_VERSION - 2)).toBe(false);
  });

  it("accepts version 9, whose agents give their changes, and 8, but not 7 nor 10", () => {
    expect(isSupportedProtocolVersion(9)).toBe(true);
    expect(isSupportedProtocolVersion(8)).toBe(true);
    expect(isSupportedProtocolVersion(7)).toBe(false);
    expect(isSupportedProtocolVersion(10)).toBe(false);
  });

  it("accepts only versions that take turns: an update of the core stops no agent of version 8", () => {
    expect(TURNS_PROTOCOL_VERSION).toBe(6);
    expect(PROTOCOL_VERSION - 1).toBeGreaterThanOrEqual(TURNS_PROTOCOL_VERSION);
  });
});
