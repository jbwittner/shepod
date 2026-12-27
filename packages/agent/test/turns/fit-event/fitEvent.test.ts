import { type AgentEvent, AgentEventSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { fitEvent } from "../../../src/turns/fit-event.ts";

const QUESTION_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const QUESTION = { question: "Which color?", header: "Color", isMultiple: false, options: [] };

describe("fitEvent", () => {
  it("keeps an event that already fits", () => {
    const events: AgentEvent[] = [
      { kind: "text_delta", text: "\n" },
      { kind: "tool_started", toolUseId: "1", name: "Bash", summary: "" },
      { kind: "tool_finished", toolUseId: "1", isError: true },
      {
        kind: "tool_started",
        toolUseId: "2",
        name: "Bash",
        summary: "",
        details: { command: { start: "ls", omitted: 0, end: "" } },
      },
      {
        kind: "tool_finished",
        toolUseId: "2",
        isError: true,
        details: { output: { start: "a", omitted: 3, end: "b" }, exitCode: 1 },
      },
      { kind: "tool_started", toolUseId: "3", name: "Bash", summary: "", parentToolUseId: "2" },
      { kind: "tool_finished", toolUseId: "3", isError: true, parentToolUseId: "2" },
      { kind: "tool_finished", toolUseId: "2", isError: true, omittedSteps: 4 },
      { kind: "subagent_text", parentToolUseId: "2", text: "Hi", isTask: true },
      { kind: "context_lost" },
      { kind: "model_used", model: "claude-sonnet-5-5" },
      { kind: "completed" },
      { kind: "stopped" },
      { kind: "failed", message: "No." },
    ];
    expect(events.flatMap((event) => fitEvent(event))).toEqual(events);
  });

  it("splits a long text without breaking an emoji, losing nothing", () => {
    const text = `${"a".repeat(15_999)}😀${"b".repeat(16_000)}`;
    const texts = fitEvent({ kind: "text_delta", text }).map(
      (event) => event.kind === "text_delta" && event.text,
    );
    expect(texts).toEqual(["a".repeat(15_999), `😀${"b".repeat(15_998)}`, "bb"]);
  });

  it("cuts a long message of a sub-agent, and gives none for an empty one", () => {
    const message = { kind: "subagent_text", parentToolUseId: "2", isTask: false } as const;
    expect(fitEvent({ ...message, text: "a".repeat(16_001) })).toEqual([
      { ...message, text: "a".repeat(16_000) },
    ]);
    expect(fitEvent({ ...message, text: "" })).toEqual([]);
  });

  it("cuts the id of the sub-agent of a step as that of its tool", () => {
    const parentToolUseId = "i".repeat(200);
    const ids = [
      { kind: "tool_started", toolUseId: "1", name: "Bash", summary: "", parentToolUseId } as const,
      { kind: "tool_finished", toolUseId: "1", isError: false, parentToolUseId } as const,
      { kind: "subagent_text", parentToolUseId, text: "Hi", isTask: false } as const,
    ].map((event) => fitEvent(event)[0]);
    for (const event of ids) {
      expect(event).toMatchObject({ parentToolUseId: "i".repeat(128) });
    }
  });

  it("cuts a model's long name", () => {
    expect(fitEvent({ kind: "model_used", model: "m".repeat(200) })).toEqual([
      { kind: "model_used", model: "m".repeat(128) },
    ]);
  });

  it("gives nothing for an empty text", () => {
    expect(fitEvent({ kind: "text_delta", text: "" })).toEqual([]);
  });

  it("cuts a tool's name and summary, and its id the same way when it ends", () => {
    const toolUseId = "i".repeat(200);
    const started = { kind: "tool_started", toolUseId, name: "n".repeat(200) } as const;
    expect(fitEvent({ ...started, summary: "s".repeat(300) })).toEqual([
      {
        kind: "tool_started",
        toolUseId: "i".repeat(128),
        name: "n".repeat(128),
        summary: "s".repeat(200),
      },
    ]);
    expect(fitEvent({ kind: "tool_finished", toolUseId, isError: false })).toEqual([
      { kind: "tool_finished", toolUseId: "i".repeat(128), isError: false },
    ]);
  });

  it("names a tool without a name or an id, the same way when it ends", () => {
    expect(fitEvent({ kind: "tool_started", toolUseId: "", name: "", summary: "" })).toEqual([
      { kind: "tool_started", toolUseId: "unknown", name: "unknown", summary: "" },
    ]);
    expect(fitEvent({ kind: "tool_finished", toolUseId: "", isError: false })).toEqual([
      { kind: "tool_finished", toolUseId: "unknown", isError: false },
    ]);
  });

  it("cuts a long failure message and replaces a blank one", () => {
    expect(fitEvent({ kind: "failed", message: "m".repeat(3_000) })).toEqual([
      { kind: "failed", message: "m".repeat(2_000) },
    ]);
    expect(fitEvent({ kind: "failed", message: " \n" })).toEqual([
      { kind: "failed", message: "The agent failed without saying why." },
    ]);
  });

  it("cuts the long texts of a question, never refusing it", () => {
    const option = { label: "l".repeat(300), description: "d".repeat(1_100) };
    const question = {
      question: "q".repeat(2_100),
      header: "h".repeat(100),
      isMultiple: true,
      options: [option],
    };

    expect(
      fitEvent({ kind: "question_asked", questionId: QUESTION_ID, questions: [question] }),
    ).toStrictEqual([
      {
        kind: "question_asked",
        questionId: QUESTION_ID,
        questions: [
          {
            question: "q".repeat(2_000),
            header: "h".repeat(64),
            isMultiple: true,
            options: [{ label: "l".repeat(200), description: "d".repeat(1_000) }],
          },
        ],
      },
    ]);
  });

  it("leaves out a fifth question and an eleventh option", () => {
    const options = Array.from({ length: 11 }, (_, index) => ({
      label: `${index}`,
      description: "",
    }));
    const questions = Array.from({ length: 5 }, (_, index) => ({
      ...QUESTION,
      header: `${index}`,
      options,
    }));
    const kept = questions
      .slice(0, 4)
      .map((question) => ({ ...question, options: options.slice(0, 10) }));

    expect(fitEvent({ kind: "question_asked", questionId: QUESTION_ID, questions })).toEqual([
      { kind: "question_asked", questionId: QUESTION_ID, questions: kept },
    ]);
  });

  it("drops the unknown fields of a question and of its options", () => {
    const option = Object.assign({ preview: "x" }, { label: "Red", description: "" });
    const question = Object.assign({ multiSelect: true }, { ...QUESTION, options: [option] });

    expect(
      fitEvent({ kind: "question_asked", questionId: QUESTION_ID, questions: [question] }),
    ).toEqual([
      {
        kind: "question_asked",
        questionId: QUESTION_ID,
        questions: [{ ...QUESTION, options: [{ label: "Red", description: "" }] }],
      },
    ]);
  });

  it("passes the end of a question unchanged, with its reply", () => {
    const closed: AgentEvent = {
      kind: "question_closed",
      questionId: QUESTION_ID,
      outcome: "answered",
      reply: { kind: "choices", choices: [[0]] },
    };

    expect(fitEvent(closed)).toStrictEqual([closed]);
  });

  it("drops the fields the contract does not know, which the core would refuse", () => {
    const events: AgentEvent[] = [
      { kind: "text_delta", text: "a" },
      { kind: "tool_started", toolUseId: "1", name: "Bash", summary: "" },
      { kind: "tool_finished", toolUseId: "1", isError: false },
      { kind: "context_lost" },
      { kind: "completed" },
      { kind: "stopped" },
      { kind: "failed", message: "No." },
      { kind: "question_asked", questionId: QUESTION_ID, questions: [QUESTION] },
      {
        kind: "question_asked",
        questionId: QUESTION_ID,
        questions: [QUESTION],
        timeoutSeconds: 30,
      },
      { kind: "question_closed", questionId: QUESTION_ID, outcome: "cancelled" },
    ];
    for (const event of events) {
      const withExtra: AgentEvent = Object.assign({ sessionId: "x" }, event);
      const fitted = fitEvent(withExtra);
      expect(fitted).toEqual([event]);
      expect(fitted.every((each) => AgentEventSchema.safeParse(each).success)).toBe(true);
    }
  });

  it.each([
    { kind: "text_delta" },
    { kind: "text_delta", text: ["a"] },
    { kind: "text_delta", text: 5 },
    { kind: "tool_finished", toolUseId: "1", isError: "yes" },
    { kind: "failed" },
    { kind: "question_asked", questionId: QUESTION_ID },
    { kind: "question_asked", questionId: QUESTION_ID, questions: "Which color?" },
    { kind: "other" },
    undefined,
  ])("throws on %o, which is not an event", (event: unknown) => {
    expect(() => fitEvent(event as AgentEvent)).toThrow();
  });
});
