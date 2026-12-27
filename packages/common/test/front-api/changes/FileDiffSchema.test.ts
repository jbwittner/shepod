import { describe, expect, it } from "vitest";

import { FileDiffSchema } from "../../../src/index.ts";

describe("FileDiffSchema", () => {
  it("accepts a diff, and refuses one that does not say whether it is cut", () => {
    const diff = { text: "@@ -1 +1 @@\n-a\n+b\n", isCut: false };
    expect(FileDiffSchema.parse(diff)).toEqual(diff);
    expect(FileDiffSchema.safeParse({ text: "" }).success).toBe(false);
  });
});
