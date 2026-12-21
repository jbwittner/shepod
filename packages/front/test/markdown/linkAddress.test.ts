import { describe, expect, it } from "vitest";

import { linkAddress } from "../../src/lib/markdown.ts";

describe("linkAddress", () => {
  it("is the address of a web page or a mailbox", () => {
    expect(linkAddress("https://example.com/a?b#c")).toBe("https://example.com/a?b#c");
    expect(linkAddress("http://example.com")).toBe("http://example.com/");
    expect(linkAddress("mailto:owner@example.com")).toBe("mailto:owner@example.com");
  });

  it.each([
    "javascript:alert(1)",
    " JaVaScRiPt:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "blob:https://example.com/1",
    "/api/session",
    "//example.com",
    "\\\\example.com",
    "src/main.ts",
    "#top",
    "",
  ])("is undefined for %j, which would run code or lead inside Shepod", (href) => {
    expect(linkAddress(href)).toBeUndefined();
  });
});
