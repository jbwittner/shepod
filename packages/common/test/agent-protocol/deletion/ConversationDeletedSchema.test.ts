import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { ConversationDeletedSchema } from "../../../src/index.ts";

const MESSAGE = { type: "conversation_deleted", conversationId: randomUUID() };

describe("ConversationDeletedSchema", () => {
  it.each(["done", "failed"])("accepts a deletion that is %s", (result) => {
    const message = { ...MESSAGE, result };
    expect(ConversationDeletedSchema.parse(message)).toEqual(message);
  });

  it("refuses another result, such as the words of an error", () => {
    const message = { ...MESSAGE, result: "EACCES: permission denied" };
    expect(ConversationDeletedSchema.safeParse(message).success).toBe(false);
  });
});
