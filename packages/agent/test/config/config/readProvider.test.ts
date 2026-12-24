import { describe, expect, it } from "vitest";

import { readProvider } from "../../../src/config/config.ts";

describe("readProvider", () => {
  it("reads claude-code", () => {
    expect(readProvider({ SHEPOD_PROVIDER: "claude-code" })).toBe("claude-code");
  });

  it("is undefined when not set or empty: no default chooses an account in silence", () => {
    expect(readProvider({})).toBeUndefined();
    expect(readProvider({ SHEPOD_PROVIDER: "" })).toBeUndefined();
  });

  it.each(["claude", "openai", "Claude-Code"])("refuses %s, which is not a provider", (text) => {
    expect(readProvider({ SHEPOD_PROVIDER: text })).toBeUndefined();
  });

  it("refuses codex, which this agent cannot run yet", () => {
    expect(readProvider({ SHEPOD_PROVIDER: "codex" })).toBeUndefined();
  });
});
