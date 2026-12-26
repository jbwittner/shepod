import { describe, expect, it } from "vitest";

import {
  type Hello,
  HelloSchema,
  MISSING_ITEM_MAX_LENGTH,
  MISSING_ITEMS_MAX,
  PROTOCOL_VERSION,
} from "../../../src/index.ts";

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

  it("accepts a version 1 hello, which names nothing missing", () => {
    expect(HelloSchema.parse({ ...hello, protocolVersion: 1 })).not.toHaveProperty("missing");
  });

  it("accepts the names of what the agent lacks", () => {
    const notReady: Hello = { ...hello, missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] };

    expect(HelloSchema.parse(notReady)).toEqual(notReady);
  });

  it("bounds the number and the length of the missing names", () => {
    const longest = "a".repeat(MISSING_ITEM_MAX_LENGTH);
    const full = Array.from({ length: MISSING_ITEMS_MAX }, () => longest);

    expect(HelloSchema.safeParse({ ...hello, missing: full }).success).toBe(true);
    expect(HelloSchema.safeParse({ ...hello, missing: [...full, "a"] }).success).toBe(false);
    expect(HelloSchema.safeParse({ ...hello, missing: [`${longest}a`] }).success).toBe(false);
  });

  it("accepts the provider of the agent and its default model", () => {
    const announced: Hello = { ...hello, provider: "claude-code", model: "claude-opus-5-6" };

    expect(HelloSchema.parse(announced)).toEqual(announced);
  });

  it("accepts a hello without provider nor model, as a version 4 agent sends it", () => {
    const parsed = HelloSchema.parse({ ...hello, protocolVersion: 4 });

    expect(parsed).not.toHaveProperty("provider");
    expect(parsed).not.toHaveProperty("model");
  });

  it("rejects an unknown provider", () => {
    expect(HelloSchema.safeParse({ ...hello, provider: "claude" }).success).toBe(false);
  });

  it("rejects a model named like an option of a command", () => {
    expect(HelloSchema.safeParse({ ...hello, model: "--help" }).success).toBe(false);
  });

  it("accepts the contents the agent holds, as digests, no more than a profile has files", () => {
    const hello = {
      type: "hello",
      agent: "demo",
      protocolVersion: 3,
      agentVersion: "0.0.0",
      instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    };
    const digest = "a".repeat(64);
    const accepts = (knownContents: string[]): boolean =>
      HelloSchema.safeParse({ ...hello, knownContents }).success;

    expect(accepts(Array<string>(200).fill(digest))).toBe(true);
    expect(accepts(Array<string>(201).fill(digest))).toBe(false);
    expect(accepts(["a"])).toBe(false);
  });

  it("accepts the turns the agent still holds, 1,000 at most", () => {
    const turnId = "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11";
    const accepts = (turns: string[]): boolean =>
      HelloSchema.safeParse({ ...hello, turns }).success;

    expect(accepts([])).toBe(true);
    expect(accepts(Array<string>(1_000).fill(turnId))).toBe(true);
    expect(accepts(Array<string>(1_001).fill(turnId))).toBe(false);
    expect(accepts(["1"])).toBe(false);
  });
});
