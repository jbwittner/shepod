import { describe, expect, it } from "vitest";

import { readProvider } from "../../../src/config/config.ts";

describe("readProvider", () => {
  it.each(["claude-code", "codex"])("reads %s", (provider) => {
    expect(readProvider({ SHEPOD_PROVIDER: provider })).toBe(provider);
  });

  it("is undefined when not set or empty: no default chooses an account in silence", () => {
    expect(readProvider({})).toBeUndefined();
    expect(readProvider({ SHEPOD_PROVIDER: "" })).toBeUndefined();
  });

  it.each(["claude", "openai", "Claude-Code"])("refuses %s, which is not a provider", (text) => {
    expect(readProvider({ SHEPOD_PROVIDER: text })).toBeUndefined();
  });
});
