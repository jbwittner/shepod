import { afterEach, describe, expect, it } from "vitest";
import { readConfig } from "../../src/config.ts";
import { frontEndDir, type RunningCore, startCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET on a front-end route", () => {
  it("serves index.html for a client-side route", async () => {
    const staticDir = frontEndDir("<html>shepod</html>");
    core = await startCore({ config: { ...readConfig({}), staticDir } });
    const response = await fetch(`${core.url}/agents/demo`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<html>shepod</html>");
  });

  it("serves nothing but the API without a front end", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/agents/demo`);
    expect(response.status).toBe(404);
  });
});
