import { describe, expect, it } from "vitest";

import { readText } from "../../../src/configuration/document.ts";

describe("readText", () => {
  it("reads a UTF-8 text, without its byte order mark", () => {
    expect(readText("SOUL.md", Buffer.from("\uFEFFÉté\r\n"))).toBe("Été\r\n");
  });

  it.each([Buffer.from([0xff, 0xfe, 0x41]), Buffer.from("a\0b")])(
    "refuses bytes that are not a text",
    (bytes) => {
      expect(() => readText("p/SOUL.md", bytes)).toThrow("`p/SOUL.md` is not a UTF-8 text");
    },
  );
});
