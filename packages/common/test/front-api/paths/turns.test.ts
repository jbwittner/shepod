import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.turns", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.turns("42")).toBe("/api/conversations/42/turns");
  });

  it("builds the route pattern from a parameter name", () => {
    expect(ConversationPath.turns(":id")).toBe("/api/conversations/:id/turns");
  });
});
