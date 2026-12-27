import { describe, expect, it } from "vitest";

import { CodexSubagents } from "../../../src/drivers/codex-subagents.ts";
import { codexNaming } from "../../helpers.ts";

describe("CodexSubagents.threadsUnder", () => {
  it("gives every sub-agent named, at any depth, without the thread itself", () => {
    const subagents = new CodexSubagents();
    subagents.receive("item/started", codexNaming("main", "child", "/root/a"));
    subagents.receive("item/completed", codexNaming("child", "inner", "/root/a/b"));
    subagents.receive("item/started", codexNaming("other", "stranger", "/root/c"));
    expect(subagents.threadsUnder("main")).toEqual(["child", "inner"]);
    expect(subagents.threadsUnder("inner")).toEqual([]);
  });
});
