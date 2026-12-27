import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { OPTION_LABEL_MAX_LENGTH, type Question } from "@jbwittner/shepod-common";
import { describe, expect, it, vi } from "vitest";

import { askUser } from "../../../src/drivers/claude-questions.ts";
import type { QuestionResult } from "../../../src/turns/question-desk.ts";
import { CLAUDE_TOKEN, madeUpJwt } from "../../helpers.ts";

/** What Claude gives to its tool, with everything it may add. */
const INPUT = {
  questions: [
    {
      question: "Which color?",
      header: "Color",
      multiSelect: false,
      options: [
        { label: "Red", description: "Warm", preview: "<b>red</b>" },
        { label: "Blue", description: "Cold" },
      ],
    },
    {
      question: "Which sizes?",
      header: "Sizes",
      multiSelect: true,
      options: [
        { label: "S", description: "Small" },
        { label: "M", description: "Medium" },
      ],
    },
  ],
  metadata: { source: "test" },
};

/** What the model reads when its question could not be shown. */
const NOT_ASKED = {
  behavior: "deny",
  message:
    "The question could not be asked. Decide alone with your best judgment, and say what you chose.",
};

/** What Claude's call gave, the questions that were asked, and the signal given with them. */
type Call = {
  answer: PermissionResult | null;
  asked: Question[][];
  signals: AbortSignal[];
  signal: AbortSignal;
};

/** Calls the tool with this input, for a user who gives this result, or for a desk that refuses. */
async function call(
  result: QuestionResult | Error,
  input: Record<string, unknown> = INPUT,
  tool = "AskUserQuestion",
): Promise<Call> {
  const asked: Question[][] = [];
  const signals: AbortSignal[] = [];
  const canUseTool = askUser(
    (questions, askSignal) => {
      asked.push(questions);
      signals.push(askSignal);
      let given: Promise<QuestionResult>;
      if (result instanceof Error) {
        given = Promise.reject(result);
      } else {
        given = Promise.resolve(result);
      }
      return given;
    },
    [CLAUDE_TOKEN],
  );
  const { signal } = new AbortController();
  const answer = await canUseTool(tool, input, { signal, toolUseID: "tool-1", requestId: "r" });
  return { answer, asked, signals, signal };
}

describe("askUser", () => {
  it("asks the questions of Claude, without what the user is not shown", async () => {
    const { asked, signals, signal } = await call({ outcome: "timed_out" });
    expect(asked).toStrictEqual([
      [
        {
          question: "Which color?",
          header: "Color",
          isMultiple: false,
          options: [
            { label: "Red", description: "Warm" },
            { label: "Blue", description: "Cold" },
          ],
        },
        {
          question: "Which sizes?",
          header: "Sizes",
          isMultiple: true,
          options: [
            { label: "S", description: "Small" },
            { label: "M", description: "Medium" },
          ],
        },
      ],
    ]);
    expect(signals).toEqual([signal]);
  });

  it("gives the choices under each question, with the rest of the input", async () => {
    const reply = { kind: "choices" as const, choices: [[0], [0, 1]] };
    const { answer } = await call({ outcome: "answered", reply });
    expect(answer).toStrictEqual({
      behavior: "allow",
      updatedInput: {
        ...INPUT,
        answers: { "Which color?": "Red", "Which sizes?": "S, M" },
      },
    });
  });

  it.each([
    ["without a choice", [[0]]],
    ["whose only choice does not exist", [[0], [2]]],
  ])("leaves out a question %s", async (_, choices) => {
    const { answer } = await call({ outcome: "answered", reply: { kind: "choices", choices } });
    expect(answer).toStrictEqual({
      behavior: "allow",
      updatedInput: { ...INPUT, answers: { "Which color?": "Red" } },
    });
  });

  it("leaves out a choice that does not exist, and keeps the others", async () => {
    const reply = { kind: "choices" as const, choices: [[1], [2, 1]] };
    const { answer } = await call({ outcome: "answered", reply });
    expect(answer).toMatchObject({
      updatedInput: { answers: { "Which color?": "Blue", "Which sizes?": "M" } },
    });
  });

  it("gives the whole label of the choice, though another one starts with the same words", async () => {
    const start = "a".repeat(OPTION_LABEL_MAX_LENGTH);
    const options = [
      { label: `${start} first`, description: "" },
      { label: `${start} second`, description: "" },
    ];
    const input = { questions: [{ question: "Which?", header: "x", multiSelect: false, options }] };
    const reply = { kind: "choices" as const, choices: [[1]] };
    const { answer } = await call({ outcome: "answered", reply }, input);
    expect(answer).toMatchObject({ updatedInput: { answers: { "Which?": `${start} second` } } });
  });

  it("removes the token from every text, but answers with Claude's own words", async () => {
    const question = `Is ${CLAUDE_TOKEN} right?`;
    const option = { label: `Yes ${CLAUDE_TOKEN}`, description: `It is ${CLAUDE_TOKEN}` };
    const header = `H ${CLAUDE_TOKEN}`;
    const input = { questions: [{ question, header, multiSelect: false, options: [option] }] };
    const reply = { kind: "choices" as const, choices: [[0]] };
    const { answer, asked } = await call({ outcome: "answered", reply }, input);
    expect(asked).toEqual([
      [
        {
          question: "Is <token> right?",
          header: "H <token>",
          isMultiple: false,
          options: [{ label: "Yes <token>", description: "It is <token>" }],
        },
      ],
    ]);
    expect(answer).toEqual({
      behavior: "allow",
      updatedInput: { ...input, answers: { [question]: option.label } },
    });
  });

  it("shows a JWT, which is not the token of Claude", async () => {
    const question = `Is ${madeUpJwt({ sub: "example" })} valid?`;
    const input = { questions: [{ question, header: "x", multiSelect: false, options: [] }] };
    const { asked } = await call({ outcome: "timed_out" }, input);
    expect(asked[0]?.[0]?.question).toBe(question);
  });

  it("gives an ordinary message as the response to all the questions", async () => {
    const reply = { kind: "message" as const, text: "Do whatever is cheapest" };
    const { answer } = await call({ outcome: "answered", reply });
    expect(answer).toStrictEqual({
      behavior: "allow",
      updatedInput: { ...INPUT, answers: {}, response: "Do whatever is cheapest" },
    });
  });

  it("lets Claude decide when nobody replied in time", async () => {
    const { answer } = await call({ outcome: "timed_out" });
    expect(answer).toStrictEqual({
      behavior: "deny",
      message:
        "Nobody replied in time. Decide alone with your best judgment, and say what you chose.",
    });
  });

  it("interrupts Claude when the question is cancelled", async () => {
    const { answer } = await call({ outcome: "cancelled" });
    expect(answer).toStrictEqual({
      behavior: "deny",
      message: "The question was cancelled.",
      interrupt: true,
    });
  });

  it("lets Claude go on, without the reason, when the question is refused", async () => {
    const write = vi.spyOn(console, "log").mockImplementation(() => {});
    const { answer } = await call(new RangeError("secret reason"));
    expect(answer).toStrictEqual(NOT_ASKED);
    expect(write).toHaveBeenCalledTimes(1);
    expect(String(write.mock.calls[0]?.[0])).toContain("RangeError");
    expect(String(write.mock.calls[0]?.[0])).not.toContain("secret reason");
    write.mockRestore();
  });

  it("lets Claude go on even when the refusal itself cannot be read", async () => {
    const write = vi.spyOn(console, "log").mockImplementation(() => {});
    const unreadable = Object.defineProperty(new Error("x"), "name", {
      get: () => {
        throw new Error("unreadable");
      },
    });
    const { answer } = await call(unreadable);
    expect(answer).toStrictEqual(NOT_ASKED);
    write.mockRestore();
  });

  it.each(["Bash", "Write", "ExitPlanMode", "mcp__other__AskUserQuestion", "askuserquestion"])(
    "never allows %s, even with the input of a question",
    async (tool) => {
      const reply = { kind: "message" as const, text: "yes" };
      const { answer, asked } = await call({ outcome: "answered", reply }, INPUT, tool);
      expect(answer).toStrictEqual({
        behavior: "deny",
        message: "Nobody can approve this here.",
      });
      expect(asked).toEqual([]);
    },
  );

  it.each([
    ["nothing", {}],
    ["a text", { questions: "Which color?" }],
    ["a list of texts", { questions: ["Which color?"] }],
    ["a question without choices", { questions: [{ question: "Which?", header: "x" }] }],
  ])("does not ask %s", async (_, input) => {
    const { answer, asked } = await call({ outcome: "timed_out" }, input);
    expect(answer).toStrictEqual(NOT_ASKED);
    expect(asked).toEqual([]);
  });
});
