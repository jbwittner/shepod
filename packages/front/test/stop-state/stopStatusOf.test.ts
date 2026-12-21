import { describe, expect, it } from "vitest";

import { askStop, NO_STOP, stopStatusOf } from "../../src/lib/stop-state.ts";
import { FIRST_TURN, SECOND_TURN } from "../helpers.ts";

describe("stopStatusOf", () => {
  it("tells how the stop of this turn goes, and none for another turn", () => {
    const asked = askStop(NO_STOP, FIRST_TURN);
    expect(stopStatusOf(asked, FIRST_TURN)).toBe("stopping");
    expect(stopStatusOf(asked, SECOND_TURN)).toBe("none");
  });

  it("is none when no turn runs", () => {
    expect(stopStatusOf(NO_STOP, undefined)).toBe("none");
    expect(stopStatusOf(askStop(NO_STOP, FIRST_TURN), undefined)).toBe("none");
  });
});
