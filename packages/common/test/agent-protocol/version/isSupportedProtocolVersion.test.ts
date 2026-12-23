import { describe, expect, it } from "vitest";

import {
  isSupportedProtocolVersion,
  PROFILES_PROTOCOL_VERSION,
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

  it("accepts version 5, which names the provider, and 4, but not 3 nor 6", () => {
    expect([TURNS_PROTOCOL_VERSION, PROFILES_PROTOCOL_VERSION, PROTOCOL_VERSION]).toEqual([
      2, 3, 5,
    ]);
    expect(isSupportedProtocolVersion(5)).toBe(true);
    expect(isSupportedProtocolVersion(4)).toBe(true);
    expect(isSupportedProtocolVersion(PROFILES_PROTOCOL_VERSION)).toBe(false);
    expect(isSupportedProtocolVersion(TURNS_PROTOCOL_VERSION)).toBe(false);
    expect(isSupportedProtocolVersion(6)).toBe(false);
  });
});
