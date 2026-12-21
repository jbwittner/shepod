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

  it("accepts version 1, without turns, and version 2, which has them, but not 3", () => {
    expect(isSupportedProtocolVersion(1)).toBe(true);
    expect(isSupportedProtocolVersion(TURNS_PROTOCOL_VERSION)).toBe(true);
    expect(PROTOCOL_VERSION).toBe(2);
    expect(TURNS_PROTOCOL_VERSION).toBe(2);
    expect(isSupportedProtocolVersion(3)).toBe(false);
  });
});
