import type { AgentEvent } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { type EventContent, eventContentOf } from "../../../src/conversations/event-content.ts";

const QUESTION_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const QUESTION = { question: "Which color?", header: "Color", isMultiple: false, options: [] };

/** Each event of an agent, with what the front end receives for it. */
const TRANSLATIONS: [AgentEvent, EventContent][] = [
  [
    { kind: "text_delta", text: "Hi" },
    { kind: "text", text: "Hi" },
  ],
  [
    { kind: "tool_started", toolUseId: "t1", name: "Read", summary: "a.ts" },
    { kind: "tool_started", toolUseId: "t1", name: "Read", summary: "a.ts" },
  ],
  [
    { kind: "tool_finished", toolUseId: "t1", isError: true },
    { kind: "tool_finished", toolUseId: "t1", isError: true },
  ],
  [
    { kind: "subagent_text", parentToolUseId: "t1", text: "Done.", isTask: false },
    { kind: "subagent_text", parentToolUseId: "t1", text: "Done.", isTask: false },
  ],
  [{ kind: "context_lost" }, { kind: "context_lost" }],
  [
    { kind: "model_used", model: "claude-sonnet-5-5" },
    { kind: "model_used", model: "claude-sonnet-5-5" },
  ],
  [
    { kind: "question_asked", questionId: QUESTION_ID, questions: [QUESTION], timeoutSeconds: 300 },
    { kind: "question_asked", questionId: QUESTION_ID, questions: [QUESTION], timeoutSeconds: 300 },
  ],
  [
    { kind: "question_closed", questionId: QUESTION_ID, outcome: "timed_out" },
    { kind: "question_closed", questionId: QUESTION_ID, outcome: "timed_out" },
  ],
  [{ kind: "completed" }, { kind: "turn_completed" }],
  [{ kind: "stopped" }, { kind: "turn_stopped" }],
  [
    { kind: "failed", message: "No quota" },
    { kind: "turn_failed", message: "No quota" },
  ],
];

describe("eventContentOf", () => {
  it.each(TRANSLATIONS)("translates %o", (event, content) => {
    expect(eventContentOf(event)).toEqual(content);
  });
});
