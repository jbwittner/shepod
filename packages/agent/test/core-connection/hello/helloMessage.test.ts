import { PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { helloMessage } from "../../../src/index.ts";

const instanceId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("helloMessage", () => {
  it("announces the agent name, the versions, the instance and what is missing", () => {
    expect(helloMessage("agent-1", "1.2.3", instanceId, ["variable A"])).toEqual({
      type: "hello",
      agent: "agent-1",
      protocolVersion: PROTOCOL_VERSION,
      agentVersion: "1.2.3",
      instanceId,
      missing: ["variable A"],
    });
  });

  it("cuts the name of a missing item that the contract would refuse", () => {
    const missing = [`writable home /${"a".repeat(200)}`];
    const hello = helloMessage("agent-1", "1.2.3", instanceId, missing);
    expect(hello.missing).toEqual([`writable home /${"a".repeat(113)}`]);
  });

  it("rejects an invalid agent name", () => {
    expect(() => helloMessage("", "1.2.3", instanceId, [])).toThrow();
  });
});
