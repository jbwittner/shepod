import { SessionSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { type RunningCore, signIn, startCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/session", () => {
  it("answers the signed-in actor", async () => {
    core = await startCore();
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/session`, { headers });
    expect(response.status).toBe(200);
    expect(SessionSchema.parse(await response.json())).toEqual({ actor: { name: "owner" } });
  });

  it("answers 401 when signed out, which sends the front end to its sign-in page", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/api/session`);
    expect(response.status).toBe(401);
  });
});
