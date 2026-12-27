import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.command", () => {
  it("builds the path from the conversation's identifier and the event's number", () => {
    expect(ConversationPath.command("42", "7")).toBe("/api/conversations/42/commands/7");
  });

  it("builds the route pattern from the names of the parameters", () => {
    expect(ConversationPath.command(":id", ":number")).toBe(
      "/api/conversations/:id/commands/:number",
    );
  });
});
