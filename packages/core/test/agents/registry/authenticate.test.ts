import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentRegistry.authenticate", () => {
  it("finds the agent of a token, and nothing for an unknown or empty token", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "secret-demo", other: "secret-other" }));
    expect(registry.authenticate("secret-other")).toBe("other");
    expect(registry.authenticate("nope")).toBeUndefined();
    expect(registry.authenticate("")).toBeUndefined();
    expect(registry.authenticate(undefined)).toBeUndefined();
  });

  it("finds an agent added to the tokens since the start", () => {
    let tokens = agentTokens({ demo: "secret-demo" });
    const registry = new AgentRegistry(tokens, () => tokens);
    expect(registry.authenticate("secret-other")).toBeUndefined();

    tokens = agentTokens({ demo: "secret-demo", other: "secret-other" });
    expect(registry.authenticate("secret-other")).toBe("other");
    expect(registry.knownAgents()).toEqual(["demo", "other"]);
  });

  it("refuses a token that was replaced or removed since the start", () => {
    let tokens = agentTokens({ demo: "secret-demo", other: "secret-other" });
    const registry = new AgentRegistry(tokens, () => tokens);

    tokens = agentTokens({ demo: "secret-new" });
    expect(registry.authenticate("secret-demo")).toBeUndefined();
    expect(registry.authenticate("secret-other")).toBeUndefined();
    expect(registry.authenticate("secret-new")).toBe("demo");
  });

  it("does not read the tokens again for a peer without a token", () => {
    const reread = vi.fn(() => agentTokens({}));
    const registry = new AgentRegistry(agentTokens({ demo: "secret-demo" }), reread);
    registry.authenticate(undefined);
    registry.authenticate("");
    expect(reread).not.toHaveBeenCalled();
  });

  it("keeps the last tokens and logs why when they cannot be read again", () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    const registry = new AgentRegistry(agentTokens({ demo: "secret-demo" }), () => {
      throw new Error("entry 2 is not <agent>=<token>");
    });
    expect(registry.authenticate("secret-demo")).toBe("demo");
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).toContain("entry 2 is not <agent>=<token>");
    expect(line).not.toContain("secret-demo");
  });
});
