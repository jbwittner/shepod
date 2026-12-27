import { describe, expect, it } from "vitest";

import { ClaudeAnswer } from "../../../src/drivers/claude-answer.ts";
import { CLAUDE_TOKEN, MESSAGE_START, textDelta } from "../../helpers.ts";

describe("ClaudeAnswer.end", () => {
  it("gives the text held back, then the final event without the token", () => {
    const answer = new ClaudeAnswer([CLAUDE_TOKEN]);
    answer.read(MESSAGE_START);
    answer.read(textDelta("yes"));
    expect(answer.end({ kind: "failed", message: `bad ${CLAUDE_TOKEN}` })).toEqual([
      { kind: "text_delta", text: "s" },
      { kind: "failed", message: "bad <token>" },
    ]);
  });
});
