import { describe, expect, it } from "vitest";

import { type Hello, HelloSchema, PROTOCOL_VERSION } from "../../../src/index.ts";

const hello: Hello = {
  type: "hello",
  agent: "agent-1",
  protocolVersion: PROTOCOL_VERSION,
  agentVersion: "0.0.0",
  instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
};

describe("HelloSchema", () => {
  it("accepts a valid hello message", () => {
    expect(HelloSchema.parse(hello)).toEqual(hello);
  });

  it("rejects an agent name outside the DNS label format", () => {
    expect(HelloSchema.safeParse({ ...hello, agent: "Agent_1" }).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(HelloSchema.safeParse({ ...hello, extra: true }).success).toBe(false);
  });

  it("rejects an instance identifier that is not a UUID", () => {
    expect(HelloSchema.safeParse({ ...hello, instanceId: "1" }).success).toBe(false);
  });
});
