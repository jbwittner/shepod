import { describe, expect, it } from "vitest";

import {
  agentOf,
  answering,
  attachmentOf,
  CONVERSATION_ID,
  conversationOf,
  FakeNewPage,
  unreachable,
} from "../helpers.ts";

const PATH = "/api/conversations";
const WITH_MODELS = agentOf({ model: "sonnet", models: ["sonnet", "opus"] });

describe("NewConversation.start", () => {
  it("starts with the agent and the model chosen, goes there, and reads the lists again", async () => {
    const core = answering(201, conversationOf());
    const page = new FakeNewPage(core.fetcher, "demo");
    page.workspace.agents = [WITH_MODELS];
    page.newConversation.pickModel("opus");
    expect(await page.newConversation.start("Hello")).toBeUndefined();
    const body = JSON.stringify({ agent: "demo", text: "Hello", model: "opus" });
    expect(core.sent).toEqual([{ path: PATH, method: "POST", body }]);
    expect(page.startedIds).toEqual([CONVERSATION_ID]);
    expect(page.workspace.refreshCount).toBe(1);
  });

  it("names the files of the message", async () => {
    const core = answering(201, conversationOf());
    const attachment = attachmentOf();
    await new FakeNewPage(core.fetcher, "demo").newConversation.start("Hello", [attachment]);
    const body = { agent: "demo", text: "Hello", attachments: [attachment.id] };
    expect(core.sent[0]?.body).toBe(JSON.stringify(body));
  });

  it("names no model when the agent no longer offers the one picked", async () => {
    const core = answering(201, conversationOf());
    const page = new FakeNewPage(core.fetcher, "demo");
    page.newConversation.pickModel("opus");
    await page.newConversation.start("Hello");
    expect(core.sent[0]?.body).toBe(JSON.stringify({ agent: "demo", text: "Hello" }));
  });

  it("sends nothing without an agent, nor to one that can no longer answer", async () => {
    const core = answering(201, conversationOf());
    expect(await new FakeNewPage(core.fetcher).newConversation.start("Hello")).toBe(
      "Choose an agent first.",
    );
    const page = new FakeNewPage(core.fetcher, "demo");
    page.workspace.agents = [agentOf({ state: "offline" })];
    expect(await page.newConversation.start("Hello")).toBe("This agent is offline.");
    expect(core.sent).toEqual([]);
  });

  it("lets the core refuse an agent that the lists do not hold", async () => {
    const page = new FakeNewPage(answering(404).fetcher, "unknown");
    expect(await page.newConversation.start("Hello")).toBe("The core no longer knows this agent.");
  });

  it("gives why it was refused and stays, but reads the lists again", async () => {
    const page = new FakeNewPage(unreachable(), "demo");
    expect(await page.newConversation.start("Hello")).toBe(
      "The core cannot be reached. Try again in a moment.",
    );
    expect(page.startedIds).toEqual([]);
    expect(page.workspace.refreshCount).toBe(1);
  });
});
