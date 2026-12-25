import { AgentProvider } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { turnStatus } from "../../src/lib/turn-status.ts";

describe("turnStatus", () => {
  it("says that the agent works, whatever its provider", () => {
    expect(turnStatus("demo", AgentProvider.claudeCode, false)).toBe("demo is working…");
    expect(turnStatus("demo", AgentProvider.codex, false)).toBe("demo is working…");
    expect(turnStatus("demo", undefined, false)).toBe("demo is working…");
  });

  it("says that the agent waits while its question is open", () => {
    expect(turnStatus("demo", AgentProvider.claudeCode, true)).toBe("demo waits for your answer");
    expect(turnStatus("demo", undefined, true)).toBe("demo waits for your answer");
  });

  it("says that a Codex agent goes on working while it waits", () => {
    expect(turnStatus("demo", AgentProvider.codex, true)).toBe(
      "demo is working, and waits for your answer",
    );
  });

  it("names no agent until it is known", () => {
    expect(turnStatus(undefined, undefined, false)).toBe("The agent is working…");
    expect(turnStatus(undefined, undefined, true)).toBe("The agent waits for your answer");
  });
});
