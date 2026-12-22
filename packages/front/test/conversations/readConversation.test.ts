import { describe, expect, it } from "vitest";

import { readConversation } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, conversationOf, unreachable } from "../helpers.ts";

describe("readConversation", () => {
  it("gives the conversation with this id", async () => {
    const conversation = conversationOf();
    const core = answering(200, conversation);
    expect(await readConversation(CONVERSATION_ID, core.fetcher)).toEqual({
      status: "found",
      conversation,
    });
    expect(core.sent).toEqual([
      { path: `/api/conversations/${CONVERSATION_ID}`, method: "GET", body: undefined },
    ]);
  });

  it("is not found for an unknown id, and for an address that is not an id", async () => {
    expect(await readConversation(CONVERSATION_ID, answering(404).fetcher)).toEqual({
      status: "not_found",
    });
    expect(await readConversation("abc", answering(400).fetcher)).toEqual({ status: "not_found" });
  });

  it("asks for the id as one part of the path, whatever it holds", async () => {
    const core = answering(404);
    await readConversation("../session?x", core.fetcher);
    expect(core.sent[0]?.path).toBe("/api/conversations/..%2Fsession%3Fx");
  });

  it("is unread when the core does not answer, answers something else or breaks the contract", async () => {
    const unread = { status: "unread" };
    expect(await readConversation(CONVERSATION_ID, unreachable())).toEqual(unread);
    expect(await readConversation(CONVERSATION_ID, answering(503).fetcher)).toEqual(unread);
    expect(await readConversation(CONVERSATION_ID, answering(200, {}).fetcher)).toEqual(unread);
  });
});
