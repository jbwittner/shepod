import { describe, expect, it } from "vitest";

import { readConversations } from "../../src/lib/conversations.ts";
import { answering, conversationOf, unreachable } from "../helpers.ts";

describe("readConversations", () => {
  it("gives the conversations in the core's order", async () => {
    const conversations = [conversationOf({ title: "Newest" }), conversationOf()];
    const core = answering(200, { conversations });
    expect(await readConversations(core.fetcher)).toEqual(conversations);
    expect(core.sent).toEqual([{ path: "/api/conversations", method: "GET", body: undefined }]);
  });

  it("is undefined when the core refuses, does not answer or breaks the contract", async () => {
    expect(await readConversations(answering(401).fetcher)).toBeUndefined();
    expect(await readConversations(unreachable())).toBeUndefined();
    expect(await readConversations(answering(200, { conversations: [{}] }).fetcher)).toBe(
      undefined,
    );
  });
});
