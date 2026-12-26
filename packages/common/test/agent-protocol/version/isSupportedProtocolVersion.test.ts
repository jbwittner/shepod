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

  it("accepts version 6, which numbers the events, and 5, but not 4 nor 7", () => {
    expect(isSupportedProtocolVersion(6)).toBe(true);
    expect(isSupportedProtocolVersion(5)).toBe(true);
    expect(isSupportedProtocolVersion(4)).toBe(false);
    expect(isSupportedProtocolVersion(7)).toBe(false);
  });

  it("accepts the version before the one that takes turns: the core tells it to update", () => {
    expect(TURNS_PROTOCOL_VERSION).toBe(6);
    expect(isSupportedProtocolVersion(TURNS_PROTOCOL_VERSION - 1)).toBe(true);
  });
});
