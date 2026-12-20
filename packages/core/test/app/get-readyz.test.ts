import type { AgentSummary } from "@jbwittner/shepod-front-api";
import { ReadySchema } from "@jbwittner/shepod-front-api";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";

const registry = { list: (): AgentSummary[] => [] };

describe("GET /readyz", () => {
  it("is ready while running", async () => {
    const response = await createApp({ registry, isShuttingDown: () => false }).request("/readyz");
    expect(response.status).toBe(200);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "ready" });
  });

  it("answers 503 once shutdown starts", async () => {
    const response = await createApp({ registry, isShuttingDown: () => true }).request("/readyz");
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "shutting_down" });
  });
});
