import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.conversation", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.conversation("42")).toBe("/api/conversations/42");
  });

  it("builds the route pattern from a parameter name", () => {
    expect(ConversationPath.conversation(":id")).toBe("/api/conversations/:id");
  });
});
