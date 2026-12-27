import { describe, expect, it } from "vitest";

import { codexSubagentSettings } from "../../../src/drivers/codex-subagent-files.ts";
import { subagentOf } from "../../helpers.ts";

describe("codexSubagentSettings", () => {
  it("turns the sub-agents on, and names the file of each", () => {
    const subagents = [subagentOf({ name: "code-reviewer" }), subagentOf({ name: "tester" })];

    expect(codexSubagentSettings("/profile", subagents)).toEqual({
      features: { multi_agent_v2: true },
      agents: {
        enabled: true,
        "code-reviewer": { config_file: "/profile/agents/code-reviewer.toml" },
        tester: { config_file: "/profile/agents/tester.toml" },
      },
    });
  });

  it("sets nothing for a profile without sub-agents: the forced settings keep them off", () => {
    expect(codexSubagentSettings("/profile", [])).toEqual({});
  });
});
