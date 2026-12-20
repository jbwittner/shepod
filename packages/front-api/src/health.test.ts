import { describe, expect, it } from "vitest";
import { AgentListSchema, LiveSchema, ReadySchema } from "./index.ts";

describe("LiveSchema", () => {
  it("accepts the core response", () => {
    expect(LiveSchema.parse({ status: "ok" })).toEqual({ status: "ok" });
  });

  it("rejects another status", () => {
    expect(LiveSchema.safeParse({ status: "ko" }).success).toBe(false);
  });
});

describe("ReadySchema", () => {
  it("accepts the shutdown state", () => {
    expect(ReadySchema.parse({ status: "shutting_down" })).toEqual({ status: "shutting_down" });
  });
});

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
