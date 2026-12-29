import { describe, expect, it } from "vitest";

import { startConversation } from "../../src/lib/conversations.ts";
import { answering, conversationOf, unreachable } from "../helpers.ts";

describe("startConversation", () => {
  it("posts the agent and the message as written, and gives the new conversation", async () => {
    const conversation = conversationOf();
    const core = answering(201, conversation);
    expect(await startConversation("demo", " Hello\n", undefined, core.fetcher)).toEqual({
      ok: true,
      value: conversation,
    });
    expect(core.sent).toEqual([
      {
        path: "/api/conversations",
        method: "POST",
        body: JSON.stringify({ agent: "demo", text: " Hello\n" }),
      },
    ]);
  });

  it("gives the core's message when the agent cannot take it", async () => {
    const core = answering(409, {
      code: "agent_not_ready",
      message: 'The agent "demo" is not ready, to correct: SHEPOD_CLAUDE_OAUTH_TOKEN.',
    });
    expect(await startConversation("demo", "Hello", undefined, core.fetcher)).toEqual({
      ok: false,
      message: 'The agent "demo" is not ready, to correct: SHEPOD_CLAUDE_OAUTH_TOKEN.',
    });
  });

  it("gives the core's words when the agent does not offer the model", async () => {
    const message = 'The agent "demo" does not offer the model claude-haiku-5-5.';
    const core = answering(409, { code: "model_not_offered", message });
    expect(await startConversation("demo", "Hello", "claude-haiku-5-5", core.fetcher)).toEqual({
      ok: false,
      message,
    });
  });

  it("names the chosen model", async () => {
    const core = answering(201, conversationOf({ model: "claude-haiku-5-5" }));
    await startConversation("demo", "Hello", "claude-haiku-5-5", core.fetcher);
    expect(core.sent[0]?.body).toBe(
      JSON.stringify({ agent: "demo", text: "Hello", model: "claude-haiku-5-5" }),
    );
  });

  it("says that the core does not know the agent", async () => {
    expect(await startConversation("gone", "Hello", undefined, answering(404).fetcher)).toEqual({
      ok: false,
      message: "The core no longer knows this agent.",
    });
  });

  it("says that the session has ended", async () => {
    expect(await startConversation("demo", "Hello", undefined, answering(401).fetcher)).toEqual({
      ok: false,
      message: "Your session has ended. Sign in again.",
    });
  });

  it("refuses an empty message without asking the core", async () => {
    const core = answering(201, conversationOf());
    expect(await startConversation("demo", " \n", undefined, core.fetcher)).toEqual({
      ok: false,
      message: "Write a message first.",
    });
    expect(core.sent).toEqual([]);
  });

  it("never throws: says so when the core does not answer, or breaks the contract", async () => {
    const message = "The core cannot be reached. Try again in a moment.";
    expect(await startConversation("demo", "Hello", undefined, unreachable())).toEqual({
      ok: false,
      message,
    });
    expect(await startConversation("demo", "Hello", undefined, answering(201, {}).fetcher)).toEqual(
      {
        ok: false,
        message: "The core gave an answer this page does not understand. Reload the page.",
      },
    );
  });
});
