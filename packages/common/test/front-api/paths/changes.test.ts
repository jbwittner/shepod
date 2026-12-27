import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.changes", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.changes("42")).toBe("/api/conversations/42/changes");
  });
});
