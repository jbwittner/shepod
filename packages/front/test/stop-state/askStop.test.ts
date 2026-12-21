import { describe, expect, it } from "vitest";

import { answerStop, askStop, NO_STOP, stopStatusOf } from "../../src/lib/stop-state.ts";
import { FIRST_TURN, SECOND_TURN } from "../helpers.ts";

describe("askStop", () => {
  it("gives the same state back for a turn already being stopped, which is not asked twice", () => {
    const asked = askStop(NO_STOP, FIRST_TURN);
    expect(asked).not.toBe(NO_STOP);
    expect(askStop(asked, FIRST_TURN)).toBe(asked);
  });

  it("stops the next turn while the stop of the first one has no answer yet", () => {
    const second = askStop(askStop(NO_STOP, FIRST_TURN), SECOND_TURN);
    expect(stopStatusOf(second, SECOND_TURN)).toBe("stopping");
  });

  it("asks again for a turn whose stop was refused", () => {
    const refused = answerStop(askStop(NO_STOP, FIRST_TURN), FIRST_TURN, false);
    expect(stopStatusOf(askStop(refused, FIRST_TURN), FIRST_TURN)).toBe("stopping");
  });
});
