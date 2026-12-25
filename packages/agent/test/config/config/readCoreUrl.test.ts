import { describe, expect, it } from "vitest";

import { readCoreUrl } from "../../../src/config/config.ts";

describe("readCoreUrl", () => {
  it.each([undefined, ""])("is a core on the same machine when the variable is %j", (text) => {
    expect(readCoreUrl({ SHEPOD_CORE_URL: text })).toBe("ws://localhost:8081");
  });

  it.each(["ws://core:8081", "wss://core.lan/agents?zone=1", "http://core:8081", "https://core"])(
    "gives the address of a WebSocket: %s",
    (text) => {
      expect(readCoreUrl({ SHEPOD_CORE_URL: text })).toBe(text);
    },
  );

  it.each([
    "core:8081",
    "core",
    "ws://",
    "ftp://core",
    "ws://core:8081/#agents",
    "ws://core:99999",
  ])("is undefined for what no WebSocket can be opened with: %s", (text) => {
    expect(readCoreUrl({ SHEPOD_CORE_URL: text })).toBeUndefined();
  });
});
