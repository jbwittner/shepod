import { describe, expect, it } from "vitest";

import { diffLines } from "../../src/lib/diff-lines.ts";

const HEADER = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n";

describe("diffLines", () => {
  it("tells the kind of each line, without the header that the page already says", () => {
    const text = `${HEADER}@@ -1,2 +1,2 @@ total\n same\n-old\n+new\n\\ No newline at end of file\n`;
    expect(diffLines(text)).toEqual([
      { kind: "place", text: "@@ -1,2 +1,2 @@ total" },
      { kind: "same", text: " same" },
      { kind: "deleted", text: "-old" },
      { kind: "added", text: "+new" },
      { kind: "note", text: "\\ No newline at end of file" },
    ]);
  });

  it("takes for a change the lines of a file that look like a header", () => {
    const text = `${HEADER}@@ -1,2 +1,2 @@\n--- a\n+++ b\n`;
    expect(diffLines(text).slice(1)).toEqual([
      { kind: "deleted", text: "--- a" },
      { kind: "added", text: "+++ b" },
    ]);
  });

  it("keeps what the header alone says: a new empty file, or other rights", () => {
    const text = "diff --git a/a b/a\nold mode 100644\nnew mode 100755\n";
    expect(diffLines(text)).toEqual([
      { kind: "note", text: "old mode 100644" },
      { kind: "note", text: "new mode 100755" },
    ]);
    expect(diffLines("")).toEqual([]);
  });

  it("gives both parts of a link that became a file", () => {
    const part = `${HEADER}@@ -1 +1 @@\n-a\n`;
    expect(diffLines(part + part).filter((line) => line.kind === "deleted")).toHaveLength(2);
    expect(diffLines(part + part)).toHaveLength(4);
  });
});
