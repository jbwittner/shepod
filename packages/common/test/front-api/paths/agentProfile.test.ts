import { describe, expect, it } from "vitest";

import { ConfigurationPath } from "../../../src/index.ts";

describe("ConfigurationPath.agentProfile", () => {
  it("builds the path from the agent's name", () => {
    expect(ConfigurationPath.agentProfile("demo")).toBe("/api/configuration/agents/demo");
  });
});
