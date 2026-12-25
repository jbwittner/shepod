import { describe, expect, it } from "vitest";

import { chosenProblem } from "../../src/lib/new-conversation.ts";
import { agentOf } from "../helpers.ts";

const AGENTS = [agentOf(), agentOf({ name: "away", state: "offline" })];

describe("chosenProblem", () => {
  it.each([
    ["it can take a message", "demo", undefined],
    ["it left", "away", "This agent is offline."],
    ["the core does not list it", "unknown", undefined],
    ["none is chosen", undefined, undefined],
  ])("says why the chosen agent cannot answer when %s", (_case, name, problem) => {
    expect(chosenProblem(AGENTS, name)).toBe(problem);
  });
});
