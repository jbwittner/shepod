import { describe, expect, it } from "vitest";

import { FakeNewPage, unreachable } from "../helpers.ts";

describe("NewConversation.pickModel", () => {
  it("picks the model, with the same agent", () => {
    const page = new FakeNewPage(unreachable(), "demo");
    page.newConversation.pickModel("opus");
    expect(page.choice).toEqual({ agentName: "demo", pickedModel: "opus" });
  });
});
