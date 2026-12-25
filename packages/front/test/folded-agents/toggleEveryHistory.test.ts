import { describe, expect, it } from "vitest";

import { toggleEveryHistory } from "../../src/lib/folded-agents.ts";
import { groupOf } from "../helpers.ts";

const GROUPS = [groupOf("demo", 2), groupOf("other", 1), groupOf("new", 0)];

describe("toggleEveryHistory", () => {
  it("folds every agent while a history shows, those without a conversation too", () => {
    expect(toggleEveryHistory(GROUPS, ["demo"])).toEqual(["demo", "other", "new"]);
  });

  it("shows every history again once they all are hidden", () => {
    expect(toggleEveryHistory(GROUPS, ["demo", "other"])).toEqual([]);
  });
});
