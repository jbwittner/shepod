import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.loss", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.loss("42")).toBe("/api/conversations/42/loss");
  });
});
