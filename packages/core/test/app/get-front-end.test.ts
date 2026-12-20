import type { AgentSummary } from "@jbwittner/shepod-front-api";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { frontEndDir } from "../helpers.ts";

const registry = { list: (): AgentSummary[] => [] };

describe("GET on a front-end route", () => {
  it("serves index.html for a client-side route", async () => {
    const staticDir = frontEndDir("<html>shepod</html>");
    const app = createApp({ registry, isShuttingDown: () => false, staticDir });
    const response = await app.request("/agents/demo");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<html>shepod</html>");
  });
});
