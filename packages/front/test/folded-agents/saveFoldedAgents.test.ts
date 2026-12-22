import { describe, expect, it } from "vitest";

import { saveFoldedAgents } from "../../src/lib/folded-agents.ts";

describe("saveFoldedAgents", () => {
  it("keeps the names under their key", () => {
    const saved = new Map<string, string>();
    saveFoldedAgents({ setItem: (key, value) => saved.set(key, value) }, ["demo", "laptop"]);
    expect(saved.get("shepod.folded-agents")).toBe('["demo","laptop"]');
  });

  it("ignores a storage that refuses to write: the histories stay folded on this page", () => {
    const refusing: Pick<Storage, "setItem"> = {
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    expect(() => {
      saveFoldedAgents(refusing, ["demo"]);
    }).not.toThrow();
  });
});
