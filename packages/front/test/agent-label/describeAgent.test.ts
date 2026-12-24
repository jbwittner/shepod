import { describe, expect, it } from "vitest";

import { describeAgent } from "../../src/lib/agent-label.ts";

describe("describeAgent", () => {
  it("shows an offline agent by its state only", () => {
    expect(describeAgent({ name: "demo", state: "offline", models: [] })).toBe("offline");
  });

  it("shows the version of an online agent", () => {
    const agent = { name: "demo", state: "online" as const, models: [], agentVersion: "1.2.0" };
    expect(describeAgent(agent)).toBe("online · v1.2.0");
  });

  it("says when an online agent needs updating", () => {
    const agent = {
      name: "demo",
      state: "online" as const,
      models: [],
      agentVersion: "1.1.0",
      needsUpdate: true,
    };
    expect(describeAgent(agent)).toBe("online · v1.1.0 · needs updating");
  });

  it("says when an online agent is not ready, but not when it misses nothing", () => {
    const agent = { name: "demo", state: "online" as const, models: [], agentVersion: "1.2.0" };
    expect(describeAgent({ ...agent, missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] })).toBe(
      "online · v1.2.0 · not ready",
    );
    expect(describeAgent({ ...agent, missing: [] })).toBe("online · v1.2.0");
  });
});
