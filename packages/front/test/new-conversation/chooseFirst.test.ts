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

  it("takes the saved agent with its saved model, before the first available one", () => {
    const saved = { agentName: "other", pickedModel: "opus" };
    const page = new FakeNewPage(unreachable(), undefined, saved);
    page.workspace.agents = [agentOf(), agentOf({ name: "other", state: "offline" })];
    page.newConversation.chooseFirst();
    expect(page.choice).toEqual(saved);
  });

  it("takes the first available agent without the saved model when the saved one is not listed", () => {
    const saved = { agentName: "gone", pickedModel: "opus" };
    const page = new FakeNewPage(unreachable(), undefined, saved);
    page.newConversation.chooseFirst();
    expect(page.choice).toEqual({ agentName: "demo", pickedModel: undefined });
  });

  it("chooses nothing while the agents are undefined, even with a saved agent", () => {
    const saved = { agentName: "demo", pickedModel: "opus" };
    const page = new FakeNewPage(unreachable(), undefined, saved);
    page.workspace.agents = undefined;
    page.newConversation.chooseFirst();
    expect(page.choice).toEqual({ agentName: undefined, pickedModel: undefined });
  });

  it("keeps the agent of the address before the saved one, whose model is dropped", () => {
    const saved = { agentName: "other", pickedModel: "opus" };
    const page = new FakeNewPage(unreachable(), "demo", saved);
    page.newConversation.chooseFirst();
    expect(page.choice).toEqual({ agentName: "demo", pickedModel: undefined });
  });

  it("keeps the saved model when the address asks for the saved agent", () => {
    const saved = { agentName: "demo", pickedModel: "opus" };
    const page = new FakeNewPage(unreachable(), "demo", saved);
    page.newConversation.chooseFirst();
    expect(page.choice).toEqual(saved);
  });
});
