import { describe, expect, it } from "vitest";

import { emptyChoice } from "../../src/lib/choice-form.ts";
import { questionOf } from "../helpers.ts";

describe("emptyChoice", () => {
  it("chooses nothing for any question, and sends nothing", () => {
    expect(emptyChoice([questionOf(), questionOf()])).toEqual({
      selection: [[], []],
      isSending: false,
      refusal: undefined,
    });
  });
});
