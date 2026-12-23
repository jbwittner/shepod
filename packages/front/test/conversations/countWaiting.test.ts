import { describe, expect, it } from "vitest";

import { countWaiting } from "../../src/lib/conversations.ts";
import { conversationOf } from "../helpers.ts";

describe("countWaiting", () => {
  it("is 0 when no conversation waits for an answer", () => {
    expect(countWaiting([conversationOf(), conversationOf({ state: "running" })])).toBe(0);
  });

  it("counts only the conversations that wait for an answer", () => {
    const waiting = conversationOf({ state: "waiting" });
    expect(countWaiting([waiting, conversationOf({ state: "running" }), waiting])).toBe(2);
  });
});
