import { describe, expect, it } from "vitest";

import { conversationFolder } from "../../../src/turns/conversation-folder.ts";

describe("conversationFolder", () => {
  it("is in the sessions of the agent's home", () => {
    expect(conversationFolder("/home/node", "42")).toBe("/home/node/sessions/42");
  });
});
