import { AgentStatusSchema } from "@jbwittner/shepod-agent-protocol";
import { describe, expect, it } from "vitest";
import { DEMO_STATUS, demoHttpApp } from "../helpers.ts";

describe("GET /status", () => {
  it("gives its status with the core token", async () => {
    const headers = { authorization: "Bearer token-demo" };
    const response = await demoHttpApp().request("/status", { headers });
    expect(response.status).toBe(200);
    expect(AgentStatusSchema.parse(await response.json())).toEqual(DEMO_STATUS);
  });

  it("refuses the status without the right token, without details", async () => {
    for (const authorization of ["", "Bearer wrong", "token-demo"]) {
      const response = await demoHttpApp().request("/status", { headers: { authorization } });
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
    }
  });

  it("refuses the status when the agent has no token", async () => {
    const app = demoHttpApp({ readToken: () => undefined });
    const response = await app.request("/status", { headers: { authorization: "Bearer " } });
    expect(response.status).toBe(401);
  });
});
