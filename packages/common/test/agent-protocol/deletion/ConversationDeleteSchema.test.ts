import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { ConversationDeleteSchema } from "../../../src/index.ts";

describe("ConversationDeleteSchema", () => {
  it("accepts the id of a conversation, and nothing that leads out of its folder", () => {
    const message = { type: "conversation_delete", conversationId: randomUUID() };
    expect(ConversationDeleteSchema.parse(message)).toEqual(message);
    for (const conversationId of ["", "..", "../other", `${randomUUID()}/..`]) {
      expect(ConversationDeleteSchema.safeParse({ ...message, conversationId }).success).toBe(
        false,
      );
    }
  });
});
