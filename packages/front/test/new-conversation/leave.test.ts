import { describe, expect, it } from "vitest";

import { conversationOf, FakeNewPage, SlowCore } from "../helpers.ts";

const PATH = "/api/conversations";

describe("NewConversation.leave", () => {
  it("does not bring the visitor back when the conversation starts late, but reads the lists", async () => {
    const core = new SlowCore();
    const page = new FakeNewPage(core.fetcher, "demo");
    const starting = page.newConversation.start("Hello");
    page.newConversation.leave();
    await core.answer(PATH, conversationOf(), "oldest", 201);
    expect(await starting).toBeUndefined();
    expect(page.startedIds).toEqual([]);
    expect(page.workspace.refreshCount).toBe(1);
  });
});
