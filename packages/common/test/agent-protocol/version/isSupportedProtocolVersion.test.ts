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

  it("accepts version 8, whose profiles have no permissions, and 7, but not 6 nor 9", () => {
    expect(isSupportedProtocolVersion(8)).toBe(true);
    expect(isSupportedProtocolVersion(7)).toBe(true);
    expect(isSupportedProtocolVersion(6)).toBe(false);
    expect(isSupportedProtocolVersion(9)).toBe(false);
  });

  it("accepts only versions that take turns: an update of the core stops no agent of version 7", () => {
    expect(TURNS_PROTOCOL_VERSION).toBe(6);
    expect(PROTOCOL_VERSION - 1).toBeGreaterThanOrEqual(TURNS_PROTOCOL_VERSION);
  });
});
