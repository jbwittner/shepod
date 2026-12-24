import { PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { helloMessage } from "../../../src/index.ts";

const instanceId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const MODEL = "claude-opus-5-6";

describe("helloMessage", () => {
  it("announces the agent name, the versions, the instance, what is missing, the provider and the model", () => {
    expect(
      helloMessage("agent-1", "1.2.3", instanceId, ["variable A"], "claude-code", MODEL),
    ).toEqual({
      type: "hello",
      agent: "agent-1",
      protocolVersion: PROTOCOL_VERSION,
      agentVersion: "1.2.3",
      instanceId,
      missing: ["variable A"],
      provider: "claude-code",
      model: MODEL,
    });
  });

  it("leaves out a provider and a model that are missing or wrong", () => {
    const hello = helloMessage("agent-1", "1.2.3", instanceId, [], undefined, undefined);
    expect(hello).not.toHaveProperty("provider");
    expect(hello).not.toHaveProperty("model");
  });

  it("announces the provider alone when the model is missing or wrong", () => {
    const hello = helloMessage("agent-1", "1.2.3", instanceId, [], "claude-code", undefined);
    expect(hello.provider).toBe("claude-code");
    expect(hello).not.toHaveProperty("model");
  });

  it("leaves out the model without a provider: it may be a token given in the wrong variable", () => {
    const token = "sk-ant-oat01-made-up";
    const hello = helloMessage("agent-1", "1.2.3", instanceId, [], undefined, token);
    expect(hello).not.toHaveProperty("provider");
    expect(hello).not.toHaveProperty("model");
  });

  it("cuts the name of a missing item that the contract would refuse", () => {
    const missing = [`writable home /${"a".repeat(200)}`];
    const hello = helloMessage("agent-1", "1.2.3", instanceId, missing, undefined, undefined);
    expect(hello.missing).toEqual([`writable home /${"a".repeat(113)}`]);
  });

  it("rejects an invalid agent name", () => {
    expect(() => helloMessage("", "1.2.3", instanceId, [], undefined, undefined)).toThrow();
  });
});
