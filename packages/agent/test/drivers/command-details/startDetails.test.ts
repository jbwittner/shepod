import { describe, expect, it } from "vitest";

import { startDetails } from "../../../src/drivers/command-details.ts";
import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN } from "../../helpers.ts";

const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);

describe("startDetails", () => {
  it("keeps the lines of the command, which its summary loses", () => {
    expect(startDetails("cd /tmp\nls", redactor)).toEqual({
      command: { start: "cd /tmp\nls", omitted: 0, end: "" },
    });
  });

  it("hides a token across the cut", () => {
    const command = `${"a".repeat(15_990)}${CLAUDE_TOKEN}`;
    expect(startDetails(command, redactor)).toEqual({
      command: { start: `${"a".repeat(15_990)}<token>`, omitted: 0, end: "" },
    });
  });
});
