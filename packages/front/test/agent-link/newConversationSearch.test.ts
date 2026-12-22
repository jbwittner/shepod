import { describe, expect, it } from "vitest";

import { newConversationSearch } from "../../src/lib/agent-link.ts";

describe("newConversationSearch", () => {
  it("names the agent in the address", () => {
    expect(newConversationSearch("web-shop")).toBe("?agent=web-shop");
  });

  it("escapes a name that would change the address", () => {
    expect(newConversationSearch("a&b=c")).toBe("?agent=a%26b%3Dc");
  });
});
