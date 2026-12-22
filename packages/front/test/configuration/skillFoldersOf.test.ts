import { describe, expect, it } from "vitest";

import { skillFoldersOf } from "../../src/lib/configuration.ts";

describe("skillFoldersOf", () => {
  it("gives each folder once, in the order of the agents", () => {
    const agents = [
      { name: "a", isKnown: true, skillFolders: ["skills/java", "skills/git"] },
      { name: "b", isKnown: true, skillFolders: ["skills/git", "skills/stories"] },
    ];
    expect(skillFoldersOf(agents)).toEqual(["skills/java", "skills/git", "skills/stories"]);
    expect(skillFoldersOf([])).toEqual([]);
  });
});
