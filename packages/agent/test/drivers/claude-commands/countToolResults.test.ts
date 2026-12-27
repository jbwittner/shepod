import { describe, expect, it } from "vitest";

import { countToolResults } from "../../../src/drivers/claude-commands.ts";
import { claudeMessage } from "../../helpers.ts";

/** A message of the user with this content. */
function userMessage(content: unknown): ReturnType<typeof claudeMessage> {
  return claudeMessage({ type: "user", message: { content } });
}

const RESULT = { type: "tool_result", tool_use_id: "one" };

describe("countToolResults", () => {
  it("counts the results of tools, and nothing else", () => {
    expect(countToolResults(userMessage([RESULT, { type: "text", text: "a" }]))).toBe(1);
    expect(countToolResults(userMessage([RESULT, RESULT]))).toBe(2);
    expect(countToolResults(userMessage("a text"))).toBe(0);
    expect(countToolResults(claudeMessage({ type: "result" }))).toBe(0);
  });
});
