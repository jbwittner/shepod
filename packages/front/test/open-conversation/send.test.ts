import { describe, expect, it } from "vitest";

import {
  answering,
  ASKING_TURN,
  attachmentOf,
  CONVERSATION_ID,
  conversationOf,
  FakeConversationPage,
  FIRST_TURN,
  OTHER_CONVERSATION_ID,
  QUESTION_ID,
  SlowCore,
} from "../helpers.ts";

const TURNS_PATH = `/api/conversations/${CONVERSATION_ID}/turns`;
const LOADING = "The conversation is still loading. Try again in a moment.";
const DEFAULT = "";

describe("OpenConversation.send", () => {
  it("sends the message with the model selected, then shows the end and reads the lists", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    expect(await shown.conversation.send("Hello", "opus")).toBeUndefined();
    const body = JSON.stringify({ text: "Hello", model: "opus" });
    expect(core.sent).toEqual([{ path: TURNS_PATH, method: "POST", body }]);
    expect(shown.takenCount).toBe(1);
    expect(shown.workspace.refreshCount).toBe(1);
  });

  it("names the files of the message", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    const attachment = attachmentOf();
    await shown.conversation.send("See it", DEFAULT, [attachment]);
    const body = JSON.stringify({ text: "See it", attachments: [attachment.id] });
    expect(core.sent[0]?.body).toBe(body);
  });

  it("names no model for the agent's default", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    await shown.conversation.send("Hello", DEFAULT);
    expect(core.sent[0]?.body).toBe(JSON.stringify({ text: "Hello" }));
  });

  it("gives why the core refused the message, and moves nothing", async () => {
    const refusal = { code: "agent_offline", message: "This agent is offline." };
    const shown = new FakeConversationPage(answering(409, refusal).fetcher);
    expect(await shown.conversation.send("Hello", DEFAULT)).toBe("This agent is offline.");
    expect(shown.takenCount).toBe(0);
    expect(shown.workspace.refreshCount).toBe(0);
  });

  it("sends nothing until the conversation and the agents are known", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    shown.workspace.conversations = [];
    expect(await shown.conversation.send("Hello", DEFAULT)).toBe(LOADING);
    shown.workspace.conversations = [conversationOf()];
    shown.workspace.agents = undefined;
    expect(await shown.conversation.send("Hello", DEFAULT)).toBe(LOADING);
    expect(core.sent).toEqual([]);
  });

  it("answers the open question in place of sending a message, even before the lists come", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(ASKING_TURN);
    shown.workspace.agents = undefined;
    expect(await shown.conversation.send("Green", "opus")).toBeUndefined();
    const reply = { kind: "message", text: "Green" };
    const body = JSON.stringify({ turnId: FIRST_TURN, questionId: QUESTION_ID, reply });
    const path = `/api/conversations/${CONVERSATION_ID}/answer`;
    expect(core.sent).toEqual([{ path, method: "POST", body }]);
  });

  it("leaves the next conversation alone when its answer comes after the user changed", async () => {
    const core = new SlowCore();
    const left = new FakeConversationPage(core.fetcher);
    const close = left.followWith([]);
    const sending = left.conversation.send("Hello", DEFAULT);
    close();
    const next = new FakeConversationPage(core.fetcher, OTHER_CONVERSATION_ID);
    next.workspace.conversations = [conversationOf({ id: OTHER_CONVERSATION_ID })];
    next.followWith([]);
    const { page } = next;
    const refreshesBefore = left.workspace.refreshCount;
    await core.answer(TURNS_PATH, {}, "oldest", 202);
    expect(await sending).toBeUndefined();
    expect(next.page).toBe(page);
    expect(next.takenCount).toBe(0);
    // The lists belong to the application: the conversation that was left changed in them too.
    expect(left.workspace.refreshCount).toBe(refreshesBefore + 1);
  });
});
