import { describe, expect, it } from "vitest";

import { stopTurn } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, FIRST_TURN, unreachable } from "../helpers.ts";

describe("stopTurn", () => {
  it("names the turn to stop, and says that the core accepted", async () => {
    const core = answering(202);
    expect(await stopTurn(CONVERSATION_ID, FIRST_TURN, core.fetcher)).toBe("accepted");
    expect(core.sent).toEqual([
      {
        path: `/api/conversations/${CONVERSATION_ID}/stop`,
        method: "POST",
        body: JSON.stringify({ turnId: FIRST_TURN }),
      },
    ]);
  });

  it.each([
    [401, "denied"],
    [404, "denied"],
    [500, "unclear"],
    [503, "unclear"],
    [504, "unclear"],
  ])("tells after a %i if the turn may be stopped all the same: %s", async (status, answer) => {
    const { fetcher } = answering(status);
    expect(await stopTurn(CONVERSATION_ID, FIRST_TURN, fetcher)).toBe(answer);
  });

  it("is unclear when the core does not answer", async () => {
    expect(await stopTurn(CONVERSATION_ID, FIRST_TURN, unreachable())).toBe("unclear");
  });
});
