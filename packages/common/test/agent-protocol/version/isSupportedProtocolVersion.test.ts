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

  it("accepts version 2, without profiles, and version 3, which has them, but not 1 nor 4", () => {
    expect(isSupportedProtocolVersion(1)).toBe(false);
    expect(isSupportedProtocolVersion(TURNS_PROTOCOL_VERSION)).toBe(true);
    expect(isSupportedProtocolVersion(PROFILES_PROTOCOL_VERSION)).toBe(true);
    expect([TURNS_PROTOCOL_VERSION, PROFILES_PROTOCOL_VERSION, PROTOCOL_VERSION]).toEqual([
      2, 3, 3,
    ]);
    expect(isSupportedProtocolVersion(4)).toBe(false);
  });
});
