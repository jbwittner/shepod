import { describe, expect, it } from "vitest";

import { menuLabel } from "../../src/lib/conversations.ts";

describe("menuLabel", () => {
  it("only names the conversations when none waits", () => {
    expect(menuLabel(0)).toBe("Conversations");
  });

  it("says that one waits for the user's answer", () => {
    expect(menuLabel(1)).toBe("Conversations, one waits for your answer");
  });

  it("says how many wait when there are several", () => {
    expect(menuLabel(2)).toBe("Conversations, 2 wait for your answer");
  });
});
