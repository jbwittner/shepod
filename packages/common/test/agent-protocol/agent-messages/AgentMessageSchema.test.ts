import { describe, expect, it } from "vitest";

import {
  AGENT_MODELS_MAX,
  type AgentMessage,
  AgentMessageSchema,
  type AgentUpdate,
  MISSING_ITEMS_MAX,
  type TurnEvent,
} from "../../../src/index.ts";

const update: AgentUpdate = {
  type: "agent_update",
  missing: [],
  models: [{ name: "gpt-5.5", efforts: ["low"] }],
};

/** Tells whether the schema accepts the valid update with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return AgentMessageSchema.safeParse({ ...update, ...changes }).success;
}

describe("AgentMessageSchema", () => {
  it("accepts what an agent now lacks and the models it offers", () => {
    expect(AgentMessageSchema.parse(update)).toEqual(update);
  });

  it("accepts an update without models, which leaves the list as it was", () => {
    const withoutModels: AgentUpdate = { type: "agent_update", missing: ["SHEPOD_MODEL"] };

    expect(AgentMessageSchema.parse(withoutModels)).toEqual(withoutModels);
  });

  it("accepts a turn event", () => {
    const turnEvent: TurnEvent = {
      type: "turn_event",
      sequence: 1,
      turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
      event: { kind: "completed" },
    };

    expect(AgentMessageSchema.parse(turnEvent)).toEqual(turnEvent);
  });

  it("accepts what a deletion would lose, and the end of a deletion", () => {
    const answer: AgentMessage = {
      type: "loss_answer",
      requestId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
      result: { kind: "failed", reason: "no_git" },
    };
    const deleted: AgentMessage = {
      type: "conversation_deleted",
      conversationId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
      result: "done",
    };

    expect(AgentMessageSchema.parse(answer)).toEqual(answer);
    expect(AgentMessageSchema.parse(deleted)).toEqual(deleted);
  });

  it("requires what is missing, within the bounds of a hello", () => {
    expect(isAccepted({ missing: undefined })).toBe(false);
    expect(isAccepted({ missing: Array(MISSING_ITEMS_MAX + 1).fill("a") })).toBe(false);
  });

  it("bounds the number of models", () => {
    const model = { name: "gpt-5.5", efforts: [] };

    expect(AGENT_MODELS_MAX).toBe(64);
    expect(isAccepted({ models: Array(AGENT_MODELS_MAX).fill(model) })).toBe(true);
    expect(isAccepted({ models: Array(AGENT_MODELS_MAX + 1).fill(model) })).toBe(false);
  });

  it("bounds the efforts of a model to the known ones, no more than there are", () => {
    const efforts = ["low", "medium", "high", "xhigh", "max"];
    const offers = (list: string[]): boolean =>
      isAccepted({ models: [{ name: "gpt-5.5", efforts: list }] });

    expect(offers(efforts)).toBe(true);
    expect(offers([...efforts, "low"])).toBe(false);
    expect(offers(["huge"])).toBe(false);
  });

  it("rejects a model named like an option of a command", () => {
    expect(isAccepted({ models: [{ name: "--help", efforts: [] }] })).toBe(false);
  });

  it("rejects an unknown field, on the update and on a model", () => {
    expect(isAccepted({ extra: true })).toBe(false);
    expect(isAccepted({ models: [{ name: "gpt-5.5", efforts: [], extra: true }] })).toBe(false);
  });

  it("rejects a message an agent does not send after its hello", () => {
    expect(isAccepted({ type: "hello" })).toBe(false);
  });
});
