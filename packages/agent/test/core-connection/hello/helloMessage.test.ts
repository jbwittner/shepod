import { PROTOCOL_VERSION } from "@jbwittner/shepod-agent-protocol";
import { describe, expect, it } from "vitest";
import { helloMessage } from "../../../src/index.ts";

const instanceId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("helloMessage", () => {
  it("announces the agent name, the versions and the instance", () => {
    expect(helloMessage("agent-1", "1.2.3", instanceId)).toEqual({
      type: "hello",
      agent: "agent-1",
      protocolVersion: PROTOCOL_VERSION,
      agentVersion: "1.2.3",
      instanceId,
    });
  });

  it("rejects an invalid agent name", () => {
    expect(() => helloMessage("", "1.2.3", instanceId)).toThrow();
  });
});
