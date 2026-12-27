import { describe, expect, it } from "vitest";

import { cancelMessage } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, SECOND_TURN, unreachable } from "../helpers.ts";

const NOT_CANCELLED = "The core could not cancel this message. Try again in a moment.";

describe("cancelMessage", () => {
  it("names the message to cancel, and is taken on a 204", async () => {
    const core = answering(204);
    expect(await cancelMessage(CONVERSATION_ID, SECOND_TURN, core.fetcher)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(core.sent).toEqual([
      {
        path: `/api/conversations/${CONVERSATION_ID}/cancel`,
        method: "POST",
        body: JSON.stringify({ turnId: SECOND_TURN }),
      },
    ]);
  });

  it("gives the core's words when the message no longer waits", async () => {
    const message = "This message has started: stop the turn instead.";
    const core = answering(409, { code: "turn_not_waiting", message });
    const result = await cancelMessage(CONVERSATION_ID, SECOND_TURN, core.fetcher);
    expect(result).toEqual({ ok: false, message });
  });

  it.each([
    [401, {}, "Your session has ended. Sign in again."],
    [404, {}, "The core no longer knows this conversation."],
    [409, { unexpected: true }, NOT_CANCELLED],
    [500, undefined, NOT_CANCELLED],
    [502, undefined, NOT_CANCELLED],
    [503, {}, NOT_CANCELLED],
  ])("says why after a %i with the body %j", async (status, body, message) => {
    const { fetcher } = answering(status, body);
    const result = await cancelMessage(CONVERSATION_ID, SECOND_TURN, fetcher);
    expect(result).toEqual({ ok: false, message });
  });

  it("says that the message still waits when the core cannot be reached", async () => {
    const result = await cancelMessage(CONVERSATION_ID, SECOND_TURN, unreachable());
    expect(result).toEqual({ ok: false, message: NOT_CANCELLED });
  });
});
