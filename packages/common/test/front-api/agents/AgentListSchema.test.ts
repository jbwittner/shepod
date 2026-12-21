import { describe, expect, it } from "vitest";

import { AgentListSchema } from "../../../src/index.ts";

describe("AgentListSchema", () => {
  it("accepts an online and an offline agent", () => {
    const list = {
      agents: [
        {
          name: "demo",
          state: "online",
          since: "2026-12-20T10:00:00.000Z",
          agentVersion: "0.0.0",
          needsUpdate: false,
        },
        { name: "other", state: "offline" },
      ],
    };
    expect(AgentListSchema.parse(list)).toEqual(list);
  });
});
