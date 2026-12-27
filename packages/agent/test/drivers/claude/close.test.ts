import { describe, expect, it } from "vitest";

import { ClaudeDriver } from "../../../src/drivers/claude.ts";
import { CLAUDE_TOKEN, CORE_TOKEN, FakeClaudeSdk } from "../../helpers.ts";

describe("ClaudeDriver.close", () => {
  it("resolves at once, as many times as asked: Claude has no process between two turns", async () => {
    const claude = new FakeClaudeSdk({ messages: [] });
    const driver = new ClaudeDriver({
      token: CLAUDE_TOKEN,
      otherTokens: [CORE_TOKEN],
      environment: {},
      sdk: claude.sdk,
      onQuota: () => true,
    });
    await driver.close();
    await driver.close();
    expect(claude.calls).toEqual([]);
  });
});
