import { describe, expect, it } from "vitest";

import { sendMessage } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, unreachable } from "../helpers.ts";

describe("sendMessage", () => {
  it("posts the message to the conversation", async () => {
    const core = answering(202);
    expect(await sendMessage(CONVERSATION_ID, "And then?", core.fetcher)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(core.sent).toEqual([
      {
        path: `/api/conversations/${CONVERSATION_ID}/turns`,
        method: "POST",
        body: JSON.stringify({ text: "And then?" }),
      },
    ]);
  });

  it.each([
    [409, { code: "agent_offline", message: 'The agent "demo" is offline.' }, /^The agent "demo"/],
    [409, { unexpected: true }, /refused this message/],
    [400, undefined, /refused this message/],
    [401, undefined, /session has ended/],
    [404, undefined, /no longer knows this conversation/],
    [500, undefined, /refused this message/],
    [502, undefined, /cannot be reached/],
    [503, undefined, /database is unavailable.*may have been recorded/],
  ])("says why after a %i with the body %o", async (status, body, expected) => {
    const result = await sendMessage(CONVERSATION_ID, "Hi", answering(status, body).fetcher);
    expect(result).toEqual({ ok: false, message: expect.stringMatching(expected) as string });
  });

  it("never throws, even when a 409 is not JSON or the core does not answer", async () => {
    const notJson = (): Promise<Response> =>
      Promise.resolve(new Response("<html>", { status: 409 }));
    expect(await sendMessage(CONVERSATION_ID, "Hi", notJson)).toMatchObject({ ok: false });
    expect(await sendMessage(CONVERSATION_ID, "Hi", unreachable())).toMatchObject({ ok: false });
  });

  it("refuses a message that is too long without asking the core", async () => {
    const core = answering(202);
    const result = await sendMessage(CONVERSATION_ID, "a".repeat(20_001), core.fetcher);
    expect(result).toEqual({
      ok: false,
      message: "This message is too long: 20,001 characters, 20,000 at most.",
    });
    expect(core.sent).toEqual([]);
  });
});
