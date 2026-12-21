import { AgentReadySchema } from "@jbwittner/shepod-agent-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { type RunningAgent, startAgent } from "../helpers.ts";

let agent: RunningAgent | undefined;

afterEach(async () => {
  await agent?.close();
});

describe("GET /readyz", () => {
  it("is ready when nothing is missing", async () => {
    agent = await startAgent();
    const response = await fetch(`${agent.url}/readyz`);
    expect(response.status).toBe(200);
    expect(AgentReadySchema.parse(await response.json())).toEqual({ status: "ready", missing: [] });
  });

  it("names what is missing with 503", async () => {
    agent = await startAgent({ missing: () => ["secret core_token"] });
    const response = await fetch(`${agent.url}/readyz`);
    expect(response.status).toBe(503);
    expect(AgentReadySchema.parse(await response.json())).toEqual({
      status: "not_ready",
      missing: ["secret core_token"],
    });
  });
});
