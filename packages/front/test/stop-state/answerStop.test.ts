import { describe, expect, it } from "vitest";

import { answerStop, askStop, NO_STOP, stopStatusOf } from "../../src/lib/stop-state.ts";
import { FIRST_TURN, SECOND_TURN } from "../helpers.ts";

describe("answerStop", () => {
  it("leaves the stop of the second turn as it is when the first one is refused late", () => {
    const first = askStop(NO_STOP, FIRST_TURN);
    const second = askStop(first, SECOND_TURN);
    const refused = answerStop(second, FIRST_TURN, false);
    expect(stopStatusOf(refused, SECOND_TURN)).toBe("stopping");
    const accepted = answerStop(refused, SECOND_TURN, true);
    expect(stopStatusOf(accepted, SECOND_TURN)).toBe("stopping");
  });

  it("says that the stop of the turn being stopped is refused", () => {
    const refused = answerStop(askStop(NO_STOP, FIRST_TURN), FIRST_TURN, false);
    expect(stopStatusOf(refused, FIRST_TURN)).toBe("refused");
    expect(stopStatusOf(refused, SECOND_TURN)).toBe("none");
  });

  it("goes on stopping once the core accepted, until the turn ends", () => {
    const accepted = answerStop(askStop(NO_STOP, FIRST_TURN), FIRST_TURN, true);
    expect(stopStatusOf(accepted, FIRST_TURN)).toBe("stopping");
  });
});
