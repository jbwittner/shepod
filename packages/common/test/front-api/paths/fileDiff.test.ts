import { describe, expect, it } from "vitest";

import { ConversationPath } from "../../../src/index.ts";

describe("ConversationPath.fileDiff", () => {
  it("names the file in the query, whatever its characters", () => {
    const path = ConversationPath.fileDiff("42", { repository: "my shop", path: "a&b=#é.ts" });
    const url = new URL(path, "http://core");
    expect(url.pathname).toBe("/api/conversations/42/changes/diff");
    expect(url.searchParams.get("repository")).toBe("my shop");
    expect(url.searchParams.get("path")).toBe("a&b=#é.ts");
  });
});
