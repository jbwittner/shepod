import { describe, expect, it } from "vitest";

import { oneLine } from "../../../src/drivers/one-line.ts";

describe("oneLine", () => {
  it("replaces line breaks, repeated spaces and control characters by one space", () => {
    expect(oneLine("  printf a \\\n\t&& \u0007 printf  b\r\n")).toBe("printf a \\ && printf b");
  });
});
