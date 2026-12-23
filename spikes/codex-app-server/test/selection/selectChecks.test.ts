import { describe, expect, it } from "vitest";

import { selectChecks } from "../../selection.ts";

/** The checks of a scenario, in order, each with those it needs. */
const CHECKS = { first: [], second: [], third: ["first"], fourth: ["third"] };

describe("selectChecks", () => {
  it.each([undefined, "", " , "])("takes every check when %j is asked for", (requested) => {
    expect(selectChecks(requested, CHECKS)).toEqual({
      names: ["first", "second", "third", "fourth"],
      added: [],
      isPartial: false,
    });
  });

  it("takes only the checks asked for, in the scenario's order", () => {
    expect(selectChecks(" second, first", CHECKS)).toEqual({
      names: ["first", "second"],
      added: [],
      isPartial: true,
    });
  });

  it("adds what they need, directly or not, and tells it", () => {
    expect(selectChecks("fourth", CHECKS)).toEqual({
      names: ["first", "third", "fourth"],
      added: ["first", "third"],
      isPartial: true,
    });
  });

  it("refuses an unknown check, and names the known ones", () => {
    expect(() => selectChecks("first,fith", CHECKS)).toThrow(
      'Unknown check: "fith". Known checks: first, second, third, fourth.',
    );
  });
});
