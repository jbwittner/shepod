import { ApiErrorSchema, ConfigurationCheckSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { signIn, startConfiguredCore, startCore, stopAfterTest } from "../helpers.ts";

describe("POST /api/configuration/check", () => {
  it("answers how the check ended, with the version now in use", async () => {
    const { core, headers, host } = await startConfiguredCore("{ demo: { profile: base } }");
    const check = async (): Promise<unknown> => {
      const response = await fetch(`${core.url}/api/configuration/check`, {
        method: "POST",
        headers,
      });
      expect(response.status).toBe(200);
      return ConfigurationCheckSchema.parse(await response.json());
    };

    expect(await check()).toMatchObject({ outcome: "unchanged" });
    const commit = host.commit({ "shepod.yaml": "version: 2\nagents: {}\n" }, "main");
    expect(await check()).toMatchObject({
      outcome: "new_version",
      configuration: { version: { commit } },
    });
    host.behavior.status = 500;
    expect(await check()).toMatchObject({
      outcome: "failed",
      configuration: { version: { commit }, lastCheck: { error: expect.any(String) as string } },
    });
  });

  it("refuses with 409 when no repository is configured: there is nothing to check", async () => {
    const core = stopAfterTest(await startCore());
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/configuration/check`, {
      method: "POST",
      headers,
    });

    expect(response.status).toBe(409);
    expect(ApiErrorSchema.parse(await response.json())).toEqual({
      code: "no_repository",
      message: "No repository is configured.",
    });
    const configuration = await fetch(`${core.url}/api/configuration`, { headers });
    expect(await configuration.json()).not.toHaveProperty("lastCheck");
  });

  it("answers 401 without a session", async () => {
    const core = stopAfterTest(await startCore());
    const response = await fetch(`${core.url}/api/configuration/check`, {
      method: "POST",
      headers: { origin: core.url },
    });

    expect(response.status).toBe(401);
  });
});
