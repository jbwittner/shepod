import { describe, expect, it } from "vitest";

import { isEveryHistoryFolded } from "../../src/lib/folded-agents.ts";
import { groupOf } from "../helpers.ts";

const GROUPS = [groupOf("demo", 2), groupOf("other", 1), groupOf("new", 0)];

describe("isEveryHistoryFolded", () => {
  it.each([
    ["no history is hidden", [], false],
    ["one history still shows", ["demo", "new"], false],
    ["only an agent without a conversation is not folded", ["demo", "other"], true],
  ])("tells whether nothing is left to hide when %s", (_case, folded, expected) => {
    expect(isEveryHistoryFolded(GROUPS, folded)).toBe(expected);
  });
});
