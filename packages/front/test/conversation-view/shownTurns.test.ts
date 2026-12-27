import { describe, expect, it } from "vitest";

import { EMPTY_VIEW, shownTurns } from "../../src/lib/conversation-view.ts";
import { FIRST_TURN, QUEUE, SECOND_TURN, viewOf } from "../helpers.ts";

describe("shownTurns", () => {
  it("leaves out a cancelled message, and keeps the others the same objects", () => {
    const view = viewOf([...QUEUE, { kind: "turn_cancelled", turnId: SECOND_TURN }]);
    const shown = shownTurns(view);
    expect(shown.map((turn) => turn.turnId)).toEqual([FIRST_TURN]);
    expect(shown[0]).toBe(view.turns[0]);
    expect(view.turns).toHaveLength(2);
  });

  it("is empty before the first message", () => {
    expect(shownTurns(EMPTY_VIEW)).toEqual([]);
  });
});
