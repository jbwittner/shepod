import { describe, expect, it } from "vitest";

import {
  answering,
  answeringInTurn,
  conversationOf,
  FakeConversationPage,
  OTHER_CONVERSATION_ID,
} from "../helpers.ts";

const UNLISTED = conversationOf({ title: "An old one" });

describe("OpenConversation.readUnlisted", () => {
  it("reads nothing while the stream is not open", async () => {
    const core = answering(200, UNLISTED);
    const shown = new FakeConversationPage(core.fetcher);
    shown.workspace.conversations = [];
    await shown.conversation.readUnlisted();
    expect(core.sent).toEqual([]);
  });

  it("reads nothing when the lists hold the conversation", async () => {
    const core = answering(200, UNLISTED);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith([]);
    await shown.conversation.readUnlisted();
    expect(core.sent).toEqual([]);
  });

  it("tries again after a failure, then no more once the conversation is known", async () => {
    const core = answeringInTurn([{ status: 500 }, { status: 200, body: UNLISTED }]);
    const shown = new FakeConversationPage(core.fetcher);
    shown.workspace.conversations = [conversationOf({ id: OTHER_CONVERSATION_ID })];
    // The first read comes with the opening of the stream.
    shown.followWith([]);
    expect(shown.page.read).toBeUndefined();
    await shown.conversation.readUnlisted();
    expect(shown.page.read).toEqual(UNLISTED);
    await shown.conversation.readUnlisted();
    expect(core.sent).toHaveLength(2);
  });
});
