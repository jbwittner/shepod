import type { AnswerRequest } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { answerQuestion } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, FIRST_TURN, QUESTION_ID, unreachable } from "../helpers.ts";

const CHOICES: AnswerRequest = {
  turnId: FIRST_TURN,
  questionId: QUESTION_ID,
  reply: { kind: "choices", choices: [["Red"]] },
};

/** The request that answers with this written message. */
function written(text: string): AnswerRequest {
  return { ...CHOICES, reply: { kind: "message", text } };
}

describe("answerQuestion", () => {
  it.each([CHOICES, written("Green, please.")])(
    "posts the reply to the conversation: %o",
    async (request) => {
      const core = answering(202);
      expect(await answerQuestion(CONVERSATION_ID, request, core.fetcher)).toEqual({
        ok: true,
        value: undefined,
      });
      expect(core.sent).toEqual([
        {
          path: `/api/conversations/${CONVERSATION_ID}/answer`,
          method: "POST",
          body: JSON.stringify(request),
        },
      ]);
    },
  );

  it("gives the core's words when the question is no longer open", async () => {
    const message = "The agent no longer waits for this answer.";
    const core = answering(409, { code: "question_closed", message });
    expect(await answerQuestion(CONVERSATION_ID, CHOICES, core.fetcher)).toEqual({
      ok: false,
      message,
    });
  });

  it("says that the core cannot be reached", async () => {
    expect(await answerQuestion(CONVERSATION_ID, CHOICES, unreachable())).toEqual({
      ok: false,
      message: "The core cannot be reached. Try again in a moment.",
    });
  });

  it.each([
    [" ", "Write a message first."],
    ["a".repeat(20_001), "This message is too long: 20,000 characters at most."],
  ])("does not send a written reply that cannot be sent", async (text, message) => {
    const core = answering(202);
    expect(await answerQuestion(CONVERSATION_ID, written(text), core.fetcher)).toEqual({
      ok: false,
      message,
    });
    expect(core.sent).toEqual([]);
  });
});
