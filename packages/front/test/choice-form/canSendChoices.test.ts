import { describe, expect, it } from "vitest";

import { canSendChoices } from "../../src/lib/choice-form.ts";

describe("canSendChoices", () => {
  it.each([
    ["every question has a choice", [[0], [1]], false, true],
    ["a question has no choice", [[0], []], false, false],
    ["the choices are being sent", [[0], [1]], true, false],
  ])("tells whether they can be when %s", (_case, selection, isSending, expected) => {
    expect(canSendChoices({ selection, isSending, refusal: undefined })).toBe(expected);
  });
});
