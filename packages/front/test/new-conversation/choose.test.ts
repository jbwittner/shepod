import { describe, expect, it } from "vitest";

import { FakeNewPage, unreachable } from "../helpers.ts";

describe("NewConversation.choose", () => {
  it("chooses this agent, and drops the model picked for another one", () => {
    const page = new FakeNewPage(unreachable(), "demo");
    page.newConversation.pickModel("opus");
    page.newConversation.choose("other");
    expect(page.choice).toEqual({ agentName: "other", pickedModel: undefined });
  });

  it("keeps the model when the same agent is chosen again", () => {
    const page = new FakeNewPage(unreachable(), "demo");
    page.newConversation.pickModel("opus");
    page.newConversation.choose("demo");
    expect(page.choice).toEqual({ agentName: "demo", pickedModel: "opus" });
  });
});
