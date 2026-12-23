import { describe, expect, it } from "vitest";

import { hasFollowedAnswer } from "../../question.ts";

/** A question answered with blue, then a turn that wrote it. */
const FOLLOWED = { isAnswered: true, status: "completed", choice: "blue", written: "blue\n" };

describe("hasFollowedAnswer", () => {
  it.each(["blue", "blue\n", "Blue"])("accepts the choice written as %j", (written) => {
    expect(hasFollowedAnswer({ ...FOLLOWED, written })).toBe(true);
  });

  it("refuses a right guess: no answer reached the turn", () => {
    expect(hasFollowedAnswer({ ...FOLLOWED, isAnswered: false })).toBe(false);
  });

  it.each(["interrupted", "failed"])("refuses a turn that ended as %s", (status) => {
    expect(hasFollowedAnswer({ ...FOLLOWED, status })).toBe(false);
  });

  it.each(["red or blue", "red", "not blue", "bluer", ""])("refuses a file with %j", (written) => {
    expect(hasFollowedAnswer({ ...FOLLOWED, written })).toBe(false);
  });
});
