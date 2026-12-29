import { describe, expect, it } from "vitest";

import { type CoreMessage, CoreMessageSchema, PROTOCOL_VERSION } from "../../../src/index.ts";

const turnId = "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11";

const messages: CoreMessage[] = [
  { type: "welcome", protocolVersion: PROTOCOL_VERSION },
  {
    type: "turn_start",
    conversationId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    turnId,
    text: "Say hello.",
    hasHistory: true,
  },
  { type: "turn_stop", turnId },
  { type: "turn_ack", turnId, sequence: 1 },
  {
    type: "question_answer",
    turnId,
    questionId: "5b1c8e0e-8a0e-4a34-9d0b-0b8c6f6f2d11",
    reply: { kind: "message", text: "Postgres" },
  },
  {
    type: "loss_request",
    requestId: "5b1c8e0e-8a0e-4a34-9d0b-0b8c6f6f2d11",
    conversationId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  },
  { type: "conversation_delete", conversationId: "7c9e6679-7425-40de-944b-e07fc1f90ae7" },
];

describe("CoreMessageSchema", () => {
  it.each(messages)("accepts a $type message", (message) => {
    expect(CoreMessageSchema.parse(message)).toEqual(message);
  });

  it("rejects a message that only an agent sends", () => {
    const fromAgent = { type: "turn_event", turnId, sequence: 1, event: { kind: "completed" } };

    expect(CoreMessageSchema.safeParse(fromAgent).success).toBe(false);
  });
});
