import { describe, expect, it } from "vitest";

import { checkIsFile, type TreeFile } from "../../../src/configuration/repository-tree.ts";

/** An entry of a commit of this kind. */
function entryOf(kind: TreeFile["kind"]): TreeFile {
  return { path: "skills/a", kind, isExecutable: false, size: 0, objectId: "a" };
}

describe("checkIsFile", () => {
  it("accepts a file", () => {
    expect(() => {
      checkIsFile(entryOf("file"));
    }).not.toThrow();
  });

  it.each([
    ["link", "`skills/a` is a symbolic link, which is not supported"],
    ["submodule", "`skills/a` is a submodule, which is not supported"],
  ] as const)("refuses a %s", (kind, message) => {
    expect(() => {
      checkIsFile(entryOf(kind));
    }).toThrow(message);
  });
});
