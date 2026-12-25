import { describe, expect, it } from "vitest";

import { agentOf, FakeNewPage, unreachable } from "../helpers.ts";

describe("NewConversation.chooseFirst", () => {
  it("waits for the agents, then chooses the first that can take a message", () => {
    const page = new FakeNewPage(unreachable());
    page.workspace.agents = undefined;
    page.newConversation.chooseFirst();
    expect(page.choice.agentName).toBeUndefined();
    page.workspace.agents = [agentOf({ name: "away", state: "offline" }), agentOf()];
    page.newConversation.chooseFirst();
    expect(page.choice.agentName).toBe("demo");
  });

  it("never replaces the agent chosen, even once it left", () => {
    const page = new FakeNewPage(unreachable());
    page.newConversation.chooseFirst();
    page.workspace.agents = [agentOf({ state: "offline" }), agentOf({ name: "other" })];
    page.newConversation.chooseFirst();
    expect(page.choice.agentName).toBe("demo");
  });

  it("keeps the agent that the address asks for", () => {
    const page = new FakeNewPage(unreachable(), "other");
    page.newConversation.chooseFirst();
    expect(page.choice.agentName).toBe("other");
  });
});
