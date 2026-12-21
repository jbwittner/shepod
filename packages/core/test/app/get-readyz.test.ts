import { ReadySchema } from "@jbwittner/shepod-front-api";
import { afterEach, describe, expect, it } from "vitest";
import { ShutdownState } from "../../src/shutdown-state.ts";
import { type RunningCore, startCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /readyz", () => {
  it("is ready while running with a reachable database", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/readyz`);
    expect(response.status).toBe(200);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "ready" });
  });

  it("answers 503 once shutdown starts", async () => {
    core = await startCore();
    core.app.get(ShutdownState).beforeApplicationShutdown();
    const response = await fetch(`${core.url}/readyz`);
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "shutting_down" });
  });

  it("answers 503 when the database does not answer", async () => {
    core = await startCore({ databaseHealth: { isReady: () => Promise.resolve(false) } });
    const response = await fetch(`${core.url}/readyz`);
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "database_unavailable" });
  });

  it("reports the shutdown without querying the database", async () => {
    let queries = 0;
    const isReady = (): Promise<boolean> => {
      queries += 1;
      return Promise.resolve(false);
    };
    core = await startCore({ databaseHealth: { isReady } });
    core.app.get(ShutdownState).beforeApplicationShutdown();
    const response = await fetch(`${core.url}/readyz`);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "shutting_down" });
    expect(queries).toBe(0);
  });
});
