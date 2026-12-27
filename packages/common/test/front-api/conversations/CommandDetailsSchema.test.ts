import { describe, expect, it } from "vitest";

import { type CommandDetails, CommandDetailsSchema } from "../../../src/index.ts";

const text = { start: "a", omitted: 0, end: "" };

describe("CommandDetailsSchema", () => {
  it.each<CommandDetails>([
    {},
    { command: text },
    { command: text, output: text, error: text, exitCode: 1, isOutputCut: true },
  ])("accepts %j", (details) => {
    expect(CommandDetailsSchema.parse(details)).toEqual(details);
  });

  it("rejects an unknown field", () => {
    expect(CommandDetailsSchema.safeParse({ command: text, extra: true }).success).toBe(false);
  });
});
