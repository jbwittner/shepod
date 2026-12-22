import { describe, expect, it } from "vitest";

import { readFoldedAgents } from "../../src/lib/folded-agents.ts";

/** A storage holding this value under the folded agents' key, or nothing. */
function storageWith(value: string | null): Pick<Storage, "getItem"> {
  return { getItem: (key) => (key === "shepod.folded-agents" ? value : null) };
}

describe("readFoldedAgents", () => {
  it("returns the saved names", () => {
    expect(readFoldedAgents(storageWith('["demo","laptop"]'))).toEqual(["demo", "laptop"]);
  });

  it("is empty when nothing was saved: every history is shown", () => {
    expect(readFoldedAgents(storageWith(null))).toEqual([]);
  });

  it("is empty when the saved value is not a list of names", () => {
    expect(readFoldedAgents(storageWith("{oops"))).toEqual([]);
    expect(readFoldedAgents(storageWith('{"demo":true}'))).toEqual([]);
    expect(readFoldedAgents(storageWith('["demo",3]'))).toEqual([]);
  });

  it("is empty when the storage cannot be read", () => {
    const blocked: Pick<Storage, "getItem"> = {
      getItem: () => {
        throw new Error("storage disabled");
      },
    };
    expect(readFoldedAgents(blocked)).toEqual([]);
  });
});
