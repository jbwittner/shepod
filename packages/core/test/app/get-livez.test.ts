import { LiveSchema } from "@jbwittner/shepod-front-api";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { appDeps } from "../helpers.ts";

describe("GET /livez", () => {
  it("responds according to the front-end contract", async () => {
    const response = await createApp(appDeps()).request("/livez");
    expect(response.status).toBe(200);
    expect(LiveSchema.parse(await response.json())).toEqual({ status: "ok" });
  });

  it("stays alive when the database does not answer", async () => {
    const response = await createApp(
      appDeps({ isDatabaseReady: () => Promise.resolve(false) }),
    ).request("/livez");
    expect(response.status).toBe(200);
  });
});
