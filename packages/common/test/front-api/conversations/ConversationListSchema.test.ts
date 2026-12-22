import { describe, expect, it } from "vitest";

import {
  type Conversation,
  CONVERSATION_LIST_MAX,
  ConversationListSchema,
} from "../../../src/index.ts";

const conversation: Conversation = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  agent: "demo",
  title: "Say hello.",
  state: "idle",
  createdAt: "2026-12-21T10:00:00.000Z",
  updatedAt: "2026-12-21T10:00:00.000Z",
};

describe("ConversationListSchema", () => {
  it("accepts a list of conversations", () => {
    const list = { conversations: [conversation] };

    expect(ConversationListSchema.parse(list)).toEqual(list);
  });

  it("bounds the number of conversations", () => {
    const full = Array.from({ length: CONVERSATION_LIST_MAX }, () => conversation);

    expect(CONVERSATION_LIST_MAX).toBe(500);
    expect(ConversationListSchema.safeParse({ conversations: full }).success).toBe(true);
    const tooMany = { conversations: [...full, conversation] };
    expect(ConversationListSchema.safeParse(tooMany).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    const extra = { conversations: [], extra: true };

    expect(ConversationListSchema.safeParse(extra).success).toBe(false);
  });
});
