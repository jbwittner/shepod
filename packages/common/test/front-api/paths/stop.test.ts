import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.stop", () => {
  it("builds the path from the conversation's identifier", () => {
    expect(ConversationPath.stop("42")).toBe("/api/conversations/42/stop");
  });

  it("builds the route pattern from a parameter name", () => {
    expect(ConversationPath.stop(":id")).toBe("/api/conversations/:id/stop");
  });
});
