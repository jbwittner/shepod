import type { AnswerRequest } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { answerQuestion } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, FIRST_TURN, QUESTION_ID, unreachable } from "../helpers.ts";

const CHOICES: AnswerRequest = {
  turnId: FIRST_TURN,
  questionId: QUESTION_ID,
  reply: { kind: "choices", choices: [[0]] },
};

/** The request that answers with this written message. */
function written(text: string): AnswerRequest {
  return { ...CHOICES, reply: { kind: "message", text } };
}

describe("answerQuestion", () => {
  it.each([
    ["the choices", CHOICES],
    ["a written message", written("Green, please.")],
  ])("posts %s to the conversation", async (_form, request) => {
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
  });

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
    [401, "Your session has ended. Sign in again."],
    [500, "The core refused this answer."],
    [
      503,
      "The database is unavailable. Your answer may have been recorded: check before sending it again.",
    ],
  ])(
    "speaks of an answer, not of a message, when a %i refuses choices",
    async (status, message) => {
      const core = answering(status);
      expect(await answerQuestion(CONVERSATION_ID, CHOICES, core.fetcher)).toEqual({
        ok: false,
        message,
      });
    },
  );

  it("speaks of a message when a 503 refuses a written reply", async () => {
    const result = await answerQuestion(CONVERSATION_ID, written("Green"), answering(503).fetcher);
    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(/Your message may have been recorded/) as string,
    });
  });

  it("says that the session has ended when a 401 refuses a written reply", async () => {
    const result = await answerQuestion(CONVERSATION_ID, written("Green"), answering(401).fetcher);
    expect(result).toEqual({ ok: false, message: "Your session has ended. Sign in again." });
  });

  it.each([
    ["an empty text", " ", "Write a message first."],
    [
      "a text that is too long",
      "a".repeat(20_001),
      "This message is too long: 20,000 characters at most.",
    ],
  ])("does not send %s", async (_problem, text, message) => {
    const core = answering(202);
    expect(await answerQuestion(CONVERSATION_ID, written(text), core.fetcher)).toEqual({
      ok: false,
      message,
    });
    expect(core.sent).toEqual([]);
  });
});
