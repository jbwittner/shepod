import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.cancel", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.cancel("42")).toBe("/api/conversations/42/cancel");
  });

  it("builds the route pattern from a parameter name", () => {
    expect(ConversationPath.cancel(":id")).toBe("/api/conversations/:id/cancel");
  });
});
