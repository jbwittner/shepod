import { describe, expect, it } from "vitest";

import { totalLines } from "../../src/lib/change-text.ts";

describe("totalLines", () => {
  it("adds the lines of the files, and none for a binary one", () => {
    const file = { path: "a", kind: "modified", isUncommitted: true } as const;
    const files = [
      { ...file, lines: { added: 2, deleted: 1 } },
      { ...file, lines: { added: 3, deleted: 0 } },
      file,
    ];
    expect(totalLines(files)).toEqual({ added: 5, deleted: 1 });
  });
});
