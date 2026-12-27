import { describe, expect, it } from "vitest";

import { omittedText } from "../../src/lib/change-text.ts";

describe("omittedText", () => {
  it("counts what is not shown; undefined when all is", () => {
    expect(omittedText(0, "file")).toBeUndefined();
    expect(omittedText(1, "file")).toBe("1 more file is not shown.");
    expect(omittedText(1200, "file")).toBe("1,200 more files are not shown.");
  });
});
