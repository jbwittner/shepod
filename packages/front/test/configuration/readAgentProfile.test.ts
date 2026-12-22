import { describe, expect, it } from "vitest";

import { readAgentProfile } from "../../src/lib/configuration.ts";
import { answering, unreachable } from "../helpers.ts";

const PROFILE = {
  name: "demo",
  settings: { provider: "claude", model: "claude-opus-5-6", effort: "high", permissions: "all" },
  skills: [],
  subagents: [],
};

describe("readAgentProfile", () => {
  it("gives the profile of this agent, whose name is one part of the path", async () => {
    const core = answering(200, PROFILE);
    expect(await readAgentProfile("demo", core.fetcher)).toEqual(PROFILE);
    await readAgentProfile("../check?x", core.fetcher);
    expect(core.sent.map((request) => request.path)).toEqual([
      "/api/configuration/agents/demo",
      "/api/configuration/agents/..%2Fcheck%3Fx",
    ]);
  });

  it("gives the profile of an agent that the core does not know, whatever its name", async () => {
    const profile = { ...PROFILE, name: "Not An Agent" };
    expect(await readAgentProfile(profile.name, answering(200, profile).fetcher)).toEqual(profile);
  });

  it("gives nothing when there is none, or when the core does not answer", async () => {
    expect(await readAgentProfile("demo", answering(404).fetcher)).toBeUndefined();
    expect(await readAgentProfile("demo", answering(200, {}).fetcher)).toBeUndefined();
    expect(await readAgentProfile("demo", unreachable())).toBeUndefined();
  });
});
