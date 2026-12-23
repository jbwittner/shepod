import { describe, expect, it } from "vitest";

import { disallowedTools } from "../../../src/drivers/claude-questions.ts";

/** What stays closed to every agent. */
const ALWAYS_DISALLOWED = [
  "Monitor",
  "Workflow",
  "CronCreate",
  "ScheduleWakeup",
  "EnterPlanMode",
  "ExitPlanMode",
];

describe("disallowedTools", () => {
  it("leaves the questions to an agent that can ask, without the plan mode that comes with them", () => {
    expect(disallowedTools(true)).toEqual(ALWAYS_DISALLOWED);
  });

  it("closes the questions too to an agent that never asks", () => {
    expect(disallowedTools(false)).toEqual([...ALWAYS_DISALLOWED, "AskUserQuestion"]);
  });
});
