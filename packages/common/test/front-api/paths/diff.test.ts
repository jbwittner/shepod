import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.diff", () => {
  it("builds the route pattern from a parameter name", () => {
    expect(ConversationPath.diff(":id")).toBe("/api/conversations/:id/changes/diff");
  });
});
