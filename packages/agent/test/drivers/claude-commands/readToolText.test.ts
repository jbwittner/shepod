import { describe, expect, it } from "vitest";

import { readToolText } from "../../../src/drivers/claude-commands.ts";
import { claudeMessage } from "../../helpers.ts";

/** The end of a command as its result says it to Claude, with these fields. */
function resultOf(fields: Record<string, unknown>): ReturnType<typeof claudeMessage> {
  const block = { type: "tool_result", tool_use_id: "t1", ...fields };
  return claudeMessage({ type: "user", message: { content: [block] } });
}

describe("readToolText", () => {
  it("gives the output of a command that succeeded, whatever it looks like", () => {
    const message = resultOf({ content: "Exit code 3\nhi", is_error: false });
    expect(readToolText(message, "t1")).toStrictEqual({ output: "Exit code 3\nhi" });
  });

  it("gives the exit code and the output of a command that failed", () => {
    const message = resultOf({ content: "Exit code 3\nhi", is_error: true });
    expect(readToolText(message, "t1")).toStrictEqual({ output: "hi", exitCode: 3 });
  });

  it("keeps only the start of a long output, without what Claude Code writes around it", () => {
    const content =
      "<persisted-output>\nOutput too large (106.3KB). Full output saved to: /a/b.txt\n\n" +
      "Preview (first 2KB):\n1\n2\n...\n</persisted-output>";
    expect(readToolText(resultOf({ content }), "t1")).toStrictEqual({
      output: "1\n2",
      isOutputCut: true,
    });
  });

  it("gives nothing for another tool, nor for a result that is not a text", () => {
    expect(readToolText(resultOf({ content: "hi" }), "t2")).toStrictEqual({});
    expect(readToolText(resultOf({ content: [{ type: "image" }] }), "t1")).toStrictEqual({});
  });
});
