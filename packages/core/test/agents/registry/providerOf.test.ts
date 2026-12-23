import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection } from "../../helpers.ts";

describe("AgentRegistry.providerOf", () => {
  it("gives the last provider announced, even by an agent now offline", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const connection = fakeConnection("i1", { provider: "codex" });
    registry.accept("demo", connection);
    expect(registry.providerOf("demo")).toBe("codex");

    registry.release("demo", connection);
    expect(registry.providerOf("demo")).toBe("codex");
  });

  it("is undefined for an agent that never announced one", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t", other: "u" }));
    registry.accept("demo", fakeConnection("i1", { provider: undefined }));
    expect(registry.providerOf("demo")).toBeUndefined();
    expect(registry.providerOf("other")).toBeUndefined();
  });
});
