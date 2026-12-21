import { AgentStatusSchema } from "@jbwittner/shepod-agent-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_STATUS, type RunningAgent, startAgent } from "../helpers.ts";

let agent: RunningAgent | undefined;

afterEach(async () => {
  await agent?.close();
});

describe("GET /status", () => {
  it("gives its status with the core token", async () => {
    agent = await startAgent();
    const headers = { authorization: "Bearer token-demo" };
    const response = await fetch(`${agent.url}/status`, { headers });
    expect(response.status).toBe(200);
    expect(AgentStatusSchema.parse(await response.json())).toEqual(DEMO_STATUS);
  });

  it("refuses the status without the right token, without details", async () => {
    agent = await startAgent();
    for (const authorization of ["", "Bearer wrong", "token-demo"]) {
      const response = await fetch(`${agent.url}/status`, { headers: { authorization } });
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
    }
  });

  it("refuses the status when the agent has no token", async () => {
    agent = await startAgent({ readToken: () => undefined });
    const response = await fetch(`${agent.url}/status`, { headers: { authorization: "Bearer " } });
    expect(response.status).toBe(401);
  });
});
