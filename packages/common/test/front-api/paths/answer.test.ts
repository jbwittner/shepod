import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.answer", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.answer("42")).toBe("/api/conversations/42/answer");
  });

  it("builds the route pattern from a parameter name", () => {
    expect(ConversationPath.answer(":id")).toBe("/api/conversations/:id/answer");
  });
});
