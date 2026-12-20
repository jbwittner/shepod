import { AgentListSchema, type AgentSummary } from "@jbwittner/shepod-front-api";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { appDeps } from "../helpers.ts";

const registry = { list: (): AgentSummary[] => [{ name: "demo", state: "offline" }] };

describe("GET /api/agents", () => {
  it("lists the agents according to the front-end contract", async () => {
    const app = createApp(appDeps({ registry }));
    const response = await app.request("/api/agents");
    expect(AgentListSchema.parse(await response.json())).toEqual({
      agents: [{ name: "demo", state: "offline" }],
    });
  });
});
