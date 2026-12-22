import { describe, expect, it } from "vitest";

import { stopTurn } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, FIRST_TURN, unreachable } from "../helpers.ts";

describe("stopTurn", () => {
  it("names the turn to stop, and is true once the core accepted", async () => {
    const core = answering(202);
    expect(await stopTurn(CONVERSATION_ID, FIRST_TURN, core.fetcher)).toBe(true);
    expect(core.sent).toEqual([
      {
        path: `/api/conversations/${CONVERSATION_ID}/stop`,
        method: "POST",
        body: JSON.stringify({ turnId: FIRST_TURN }),
      },
    ]);
  });

  it("is false when the core refuses or does not answer", async () => {
    expect(await stopTurn(CONVERSATION_ID, FIRST_TURN, answering(503).fetcher)).toBe(false);
    expect(await stopTurn(CONVERSATION_ID, FIRST_TURN, unreachable())).toBe(false);
  });
});
