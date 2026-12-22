import { describe, expect, it } from "vitest";

import { runningTurn } from "../../src/lib/conversation-view.ts";
import { FIRST_TURN, SECOND_TURN, viewOf } from "../helpers.ts";

const TWO_MESSAGES = [
  { kind: "user_message", turnId: FIRST_TURN, text: "Hello" },
  { kind: "turn_started", turnId: FIRST_TURN },
  { kind: "user_message", turnId: SECOND_TURN, text: "And then?" },
] as const;

describe("runningTurn", () => {
  it("is the turn in progress, not the one that waits", () => {
    expect(runningTurn(viewOf([...TWO_MESSAGES]))?.turnId).toBe(FIRST_TURN);
  });

  it("is undefined when no turn runs", () => {
    const view = viewOf([...TWO_MESSAGES, { kind: "turn_stopped", turnId: FIRST_TURN }]);
    expect(view.turns[0]?.state).toBe("stopped");
    expect(runningTurn(view)).toBeUndefined();
  });
});
