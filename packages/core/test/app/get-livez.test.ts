import { LiveSchema } from "@jbwittner/shepod-front-api";
import { afterEach, describe, expect, it } from "vitest";
import { type RunningCore, startCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /livez", () => {
  it("responds according to the front-end contract", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/livez`);
    expect(response.status).toBe(200);
    expect(LiveSchema.parse(await response.json())).toEqual({ status: "ok" });
  });

  it("stays alive when the database does not answer", async () => {
    core = await startCore({ databaseHealth: { isReady: () => Promise.resolve(false) } });
    const response = await fetch(`${core.url}/livez`);
    expect(response.status).toBe(200);
  });

  it("sends no X-Powered-By header", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/livez`);
    expect(response.headers.get("x-powered-by")).toBeNull();
  });

  it("sends no ETag header, which a probe has no use for", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/livez`);
    expect(response.headers.get("etag")).toBeNull();
  });
});
