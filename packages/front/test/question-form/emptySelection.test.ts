import { describe, expect, it } from "vitest";

import { emptySelection } from "../../src/lib/question-form.ts";
import { questionOf } from "../helpers.ts";

describe("emptySelection", () => {
  it("gives one empty list for each question", () => {
    expect(emptySelection([questionOf(), questionOf({ options: [] })])).toEqual([[], []]);
  });
});
