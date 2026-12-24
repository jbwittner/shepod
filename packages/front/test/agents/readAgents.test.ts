import { describe, expect, it } from "vitest";

import { readAgents } from "../../src/lib/agents.ts";
import { answering, unreachable } from "../helpers.ts";

describe("readAgents", () => {
  it("gives the agents the core knows", async () => {
    const agents = [{ name: "demo", state: "offline", models: [] }];
    const core = answering(200, { agents });
    expect(await readAgents(core.fetcher)).toEqual(agents);
    expect(core.sent).toEqual([{ path: "/api/agents", method: "GET", body: undefined }]);
  });

  it("is undefined when the core refuses, does not answer or breaks the contract", async () => {
    expect(await readAgents(answering(401).fetcher)).toBeUndefined();
    expect(await readAgents(unreachable())).toBeUndefined();
    expect(await readAgents(answering(200, { agents: "none" }).fetcher)).toBeUndefined();
  });
});
