import { describe, expect, it } from "vitest";

import { isAgentAvailable } from "../../src/lib/agent-label.ts";

describe("isAgentAvailable", () => {
  it("is true for a listed agent that can take a message", () => {
    expect(isAgentAvailable([{ name: "demo", state: "online" }], "demo")).toBe(true);
  });

  it("is false for an agent that is offline, not ready, or no longer listed", () => {
    expect(isAgentAvailable([{ name: "demo", state: "offline" }], "demo")).toBe(false);
    const notReady = { name: "demo", state: "online", missing: ["HOME"] } as const;
    expect(isAgentAvailable([{ ...notReady, missing: ["HOME"] }], "demo")).toBe(false);
    expect(isAgentAvailable([{ name: "laptop", state: "online" }], "demo")).toBe(false);
  });
});
