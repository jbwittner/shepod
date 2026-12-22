import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.events", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.events("42")).toBe("/api/conversations/42/events");
  });

  it("builds the route pattern from a parameter name", () => {
    expect(ConversationPath.events(":id")).toBe("/api/conversations/:id/events");
  });
});
