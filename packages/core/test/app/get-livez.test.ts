import type { AgentSummary } from "@jbwittner/shepod-front-api";
import { LiveSchema } from "@jbwittner/shepod-front-api";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";

const registry = { list: (): AgentSummary[] => [] };

describe("GET /livez", () => {
  it("responds according to the front-end contract", async () => {
    const response = await createApp({ registry, isShuttingDown: () => false }).request("/livez");
    expect(response.status).toBe(200);
    expect(LiveSchema.parse(await response.json())).toEqual({ status: "ok" });
  });
});
