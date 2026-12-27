import { AgentReadySchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { subagentFiles } from "../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../src/profile/profile-store.ts";
import {
  configurationMessage,
  createRunner,
  FIRST,
  type RunningAgent,
  startAgent,
  subagentOf,
  temporaryHome,
} from "../helpers.ts";

let agent: RunningAgent | undefined;

afterEach(async () => {
  await agent?.close();
});

describe("GET /readyz", () => {
  it("is ready when nothing is missing", async () => {
    agent = await startAgent();
    const response = await fetch(`${agent.url}/readyz`);
    expect(response.status).toBe(200);
    expect(AgentReadySchema.parse(await response.json())).toEqual({ status: "ready", missing: [] });
  });

  it("names what is missing with 503", async () => {
    agent = await startAgent({ missing: () => ["variable SHEPOD_CORE_TOKEN"] });
    const response = await fetch(`${agent.url}/readyz`);
    expect(response.status).toBe(503);
    expect(AgentReadySchema.parse(await response.json())).toEqual({
      status: "not_ready",
      missing: ["variable SHEPOD_CORE_TOKEN"],
    });
  });

  it("stays ready while the turns of a Codex agent are refused for a setting of its profile", async () => {
    // Nothing on the agent is to correct: the profile comes from the core.
    const missing = (): string[] => [];
    const profiles = new ProfileStore(temporaryHome(), subagentFiles, "codex");
    const configuration = { ...configurationMessage({}), subagents: [subagentOf({ maxTurns: 3 })] };
    profiles.install(configuration);
    const { runner, driver, eventsOf } = createRunner({ profiles, missing });
    agent = await startAgent({ missing });

    runner.start({ ...FIRST, configurationId: configuration.id });

    await expect
      .poll(() => eventsOf(FIRST))
      .toEqual([
        {
          kind: "failed",
          message: "Codex agents cannot apply maxTurns of the sub-agent reviewer yet.",
        },
      ]);
    expect(driver.runs).toEqual([]);
    const response = await fetch(`${agent.url}/readyz`);
    expect(response.status).toBe(200);
  });
});
