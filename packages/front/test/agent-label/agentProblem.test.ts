import { describe, expect, it } from "vitest";

import { agentProblem } from "../../src/lib/agent-label.ts";

const READY = { name: "demo", state: "online", agentVersion: "1.2.0", missing: [] } as const;

describe("agentProblem", () => {
  it("is undefined for an agent that can take a message", () => {
    expect(agentProblem({ ...READY, missing: [] })).toBeUndefined();
    expect(agentProblem({ name: "demo", state: "online", needsUpdate: false })).toBeUndefined();
  });

  it("says that the agent is offline", () => {
    expect(agentProblem({ name: "demo", state: "offline" })).toBe("This agent is offline.");
  });

  it("says that the agent needs updating", () => {
    expect(agentProblem({ ...READY, missing: [], needsUpdate: true })).toBe(
      "This agent needs updating before it can answer.",
    );
  });

  it("names what an agent that is not ready misses", () => {
    expect(agentProblem({ ...READY, missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN", "HOME"] })).toBe(
      "This agent is not ready, it misses: SHEPOD_CLAUDE_OAUTH_TOKEN, HOME.",
    );
  });

  it("gives the error of the agent's configuration, once nothing else keeps it from answering", () => {
    const configurationError = "`p/profile.yaml` is missing";
    expect(agentProblem({ ...READY, missing: [], configurationError })).toBe(
      "This agent cannot be used: `p/profile.yaml` is missing",
    );
    expect(agentProblem({ name: "demo", state: "offline", configurationError })).toBe(
      "This agent is offline.",
    );
  });
});
