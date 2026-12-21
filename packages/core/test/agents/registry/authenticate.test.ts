import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens } from "../../helpers.ts";

describe("AgentRegistry.authenticate", () => {
  it("finds the agent of a token, and nothing for an unknown or empty token", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "secret-demo", other: "secret-other" }));
    expect(registry.authenticate("secret-other")).toBe("other");
    expect(registry.authenticate("nope")).toBeUndefined();
    expect(registry.authenticate("")).toBeUndefined();
    expect(registry.authenticate(undefined)).toBeUndefined();
  });
});
