import { describe, expect, it } from "vitest";

import {
  ATTACHMENTS_PROTOCOL_VERSION,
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

  it("accepts version 13, whose agents delete conversations, and 12, but not 11 nor 14", () => {
    expect(ATTACHMENTS_PROTOCOL_VERSION).toBe(12);
    expect(isSupportedProtocolVersion(13)).toBe(true);
    expect(isSupportedProtocolVersion(12)).toBe(true);
    expect(isSupportedProtocolVersion(11)).toBe(false);
    expect(isSupportedProtocolVersion(14)).toBe(false);
  });

  it("accepts only versions that take turns: an update of the core stops no agent of version 9", () => {
    expect(TURNS_PROTOCOL_VERSION).toBe(6);
    expect(PROTOCOL_VERSION - 1).toBeGreaterThanOrEqual(TURNS_PROTOCOL_VERSION);
  });
});
