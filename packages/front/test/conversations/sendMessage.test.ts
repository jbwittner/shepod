import { describe, expect, it } from "vitest";

import { sendMessage } from "../../src/lib/conversations.ts";
import { answering, attachmentOf, CONVERSATION_ID, unreachable } from "../helpers.ts";

describe("sendMessage", () => {
  it("posts the message to the conversation", async () => {
    const core = answering(202);
    expect(await sendMessage(CONVERSATION_ID, "And then?", undefined, core.fetcher)).toEqual({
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

  it("names the chosen model", async () => {
    const core = answering(202);
    await sendMessage(CONVERSATION_ID, "And then?", "claude-haiku-5-5", core.fetcher);
    expect(core.sent[0]?.body).toBe(
      JSON.stringify({ text: "And then?", model: "claude-haiku-5-5" }),
    );
  });

  it("names the files, in their order", async () => {
    const core = answering(202);
    const files = [attachmentOf(), attachmentOf()];
    await sendMessage(CONVERSATION_ID, "See them", undefined, core.fetcher, files);
    const attachments = files.map((file) => file.id);
    expect(core.sent[0]?.body).toBe(JSON.stringify({ text: "See them", attachments }));
  });

  it("gives the core's words when the agent does not offer the model", async () => {
    const message = 'The agent "demo" does not offer the model claude-haiku-5-5.';
    const core = answering(409, { code: "model_not_offered", message });
    expect(
      await sendMessage(CONVERSATION_ID, "And then?", "claude-haiku-5-5", core.fetcher),
    ).toEqual({ ok: false, message });
  });

  it.each([
    [409, { code: "agent_offline", message: 'The agent "demo" is offline.' }, /^The agent "demo"/],
    [409, { unexpected: true }, /refused this message/],
    [400, undefined, /refused this message/],
    [401, undefined, /^Your session has ended\. Sign in again\.$/],
    [404, undefined, /no longer knows this conversation/],
    [413, undefined, /files.*too large.*25 MB/],
    [500, undefined, /refused this message/],
    [502, undefined, /cannot be reached/],
    [503, undefined, /database is unavailable.*may have been recorded/],
  ])("says why after a %i with the body %o", async (status, body, expected) => {
    const result = await sendMessage(
      CONVERSATION_ID,
      "Hi",
      undefined,
      answering(status, body).fetcher,
    );
    expect(result).toEqual({ ok: false, message: expect.stringMatching(expected) as string });
  });

  it("never throws, even when a 409 is not JSON or the core does not answer", async () => {
    const notJson = (): Promise<Response> =>
      Promise.resolve(new Response("<html>", { status: 409 }));
    expect(await sendMessage(CONVERSATION_ID, "Hi", undefined, notJson)).toMatchObject({
      ok: false,
    });
    expect(await sendMessage(CONVERSATION_ID, "Hi", undefined, unreachable())).toMatchObject({
      ok: false,
    });
  });

  it("refuses a message that is too long without asking the core", async () => {
    const core = answering(202);
    const result = await sendMessage(CONVERSATION_ID, "a".repeat(20_001), undefined, core.fetcher);
    expect(result).toEqual({
      ok: false,
      message: "This message is too long: 20,000 characters at most.",
    });
    expect(core.sent).toEqual([]);
  });
});
