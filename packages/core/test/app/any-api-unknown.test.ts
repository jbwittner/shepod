import { afterEach, describe, expect, it } from "vitest";
import { readConfig } from "../../src/config.ts";
import { frontEndDir, type RunningCore, startCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("any method on an unknown /api/ route", () => {
  it("answers 404 in JSON, even with a front end", async () => {
    const staticDir = frontEndDir("<html></html>");
    core = await startCore({ config: { ...readConfig({}), staticDir } });
    const response = await fetch(`${core.url}/api/nope`, { method: "POST" });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not found" });
  });
});
