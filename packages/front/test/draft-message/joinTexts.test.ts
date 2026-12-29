import { describe, expect, it } from "vitest";

import { joinTexts } from "../../src/lib/draft-message.ts";

describe("joinTexts", () => {
  it("puts a blank line between two texts, and nothing around one alone", () => {
    expect(joinTexts("Old", "New")).toBe("Old\n\nNew");
    expect(joinTexts("Old", "")).toBe("Old");
    expect(joinTexts("", "New")).toBe("New");
  });
});
