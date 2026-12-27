import { describe, expect, it } from "vitest";

import { endDetails } from "../../../src/drivers/command-details.ts";
import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN, leaksOf } from "../../helpers.ts";

const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);

describe("endDetails", () => {
  it("gives only what is known", () => {
    expect(endDetails({}, redactor)).toStrictEqual({});
    expect(endDetails({ output: "" }, redactor)).toStrictEqual({
      output: { start: "", omitted: 0, end: "" },
    });
    expect(
      endDetails({ output: "a", error: "b", exitCode: 3, isOutputCut: true }, redactor),
    ).toStrictEqual({
      output: { start: "a", omitted: 0, end: "" },
      error: { start: "b", omitted: 0, end: "" },
      exitCode: 3,
      isOutputCut: true,
    });
  });

  it("hides a token anywhere, also across each cut of a long output", () => {
    for (const position of [0, 15_980, 30_000, 83_990, 99_990]) {
      const output = `${"a".repeat(position)}${CLAUDE_TOKEN}${"b".repeat(100_000 - position)}`;
      const details = endDetails({ output, error: output }, redactor);
      const { start = "", omitted = 0, end = "" } = details.output ?? {};
      expect(leaksOf(start, [CLAUDE_TOKEN])).toEqual([]);
      expect(leaksOf(end, [CLAUDE_TOKEN])).toEqual([]);
      expect(omitted).toBeGreaterThan(0);
      expect(details.error).toEqual(details.output);
    }
  });

  it("removes the colors first: one in the middle of a token would hide it", () => {
    const colored = `${CLAUDE_TOKEN.slice(0, 10)}\u001B[31m${CLAUDE_TOKEN.slice(10)}\u001B[0m`;
    const cutOften = Array.from(CLAUDE_TOKEN).join("\u001B[0m");
    expect(endDetails({ output: `${colored} ${cutOften}` }, redactor).output?.start).toBe(
      "<token> <token>",
    );
  });

  it("leaves out an exit code that the contract refuses", () => {
    expect(endDetails({ exitCode: 1.5 }, redactor)).toStrictEqual({});
  });
});
