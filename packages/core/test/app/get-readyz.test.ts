import { ReadySchema } from "@jbwittner/shepod-front-api";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { appDeps } from "../helpers.ts";

describe("GET /readyz", () => {
  it("is ready while running with a reachable database", async () => {
    const response = await createApp(appDeps()).request("/readyz");
    expect(response.status).toBe(200);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "ready" });
  });

  it("answers 503 once shutdown starts", async () => {
    const response = await createApp(appDeps({ isShuttingDown: () => true })).request("/readyz");
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "shutting_down" });
  });

  it("answers 503 when the database does not answer", async () => {
    const deps = appDeps({ isDatabaseReady: () => Promise.resolve(false) });
    const response = await createApp(deps).request("/readyz");
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "database_unavailable" });
  });

  it("reports the shutdown rather than the database when both apply", async () => {
    const deps = appDeps({
      isShuttingDown: () => true,
      isDatabaseReady: () => Promise.resolve(false),
    });
    const response = await createApp(deps).request("/readyz");
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "shutting_down" });
  });
});
