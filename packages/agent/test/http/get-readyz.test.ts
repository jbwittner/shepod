import { AgentReadySchema } from "@jbwittner/shepod-agent-protocol";
import { describe, expect, it } from "vitest";
import { demoHttpApp } from "../helpers.ts";

describe("GET /readyz", () => {
  it("is ready when nothing is missing", async () => {
    const response = await demoHttpApp().request("/readyz");
    expect(response.status).toBe(200);
    expect(AgentReadySchema.parse(await response.json())).toEqual({ status: "ready", missing: [] });
  });

  it("names what is missing with 503", async () => {
    const app = demoHttpApp({ missing: () => ["secret core_token"] });
    const response = await app.request("/readyz");
    expect(response.status).toBe(503);
    expect(AgentReadySchema.parse(await response.json())).toEqual({
      status: "not_ready",
      missing: ["secret core_token"],
    });
  });
});
