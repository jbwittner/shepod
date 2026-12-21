import { describe, expect, it } from "vitest";

import { redact } from "../../redact.ts";
import { checkTokenShape } from "../../rules.ts";
import { SHAPED_TOKEN } from "../helpers.ts";

/** What the check says of a token it refuses. */
function refusalOf(token: string): string {
  let message = "";
  try {
    checkTokenShape(token);
  } catch (error) {
    message = String(error);
  }
  return message;
}

describe("checkTokenShape", () => {
  it("accepts a token of claude setup-token", () => {
    expect(() => {
      checkTokenShape(SHAPED_TOKEN);
    }).not.toThrow();
  });

  it.each([
    "sk-ant-oat01-MADE UP",
    "sk-ant-oat01-MADE\nUP",
    `${SHAPED_TOKEN} `,
    "at01-MADEUPAAAA",
    "sk-ant-api03-MADEUP",
  ])("refuses %j without quoting it", (token) => {
    const refusal = refusalOf(token);

    expect(refusal).toContain("line break");
    expect(refusal).not.toContain("MADE");
  });

  it("says it in words that redact() keeps as they are", () => {
    const refusal = JSON.stringify(refusalOf("cut"));

    expect(redact(refusal, undefined)).toBe(refusal);
  });
});
