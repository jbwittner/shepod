import { Effort, QuestionOutcome } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { claudeOptions } from "../../../src/drivers/claude-options.ts";
import type { DriverTurn } from "../../../src/turns/agent-driver.ts";

const TOKEN = "sk-ant-oat01-made-up";

/** What the options depend on, for an agent without a profile that cannot ask. */
const TURN: Pick<DriverTurn, "profile" | "model" | "folder" | "ask"> = {
  model: "claude-sonnet-5-6",
  folder: "/home/node/sessions/one",
};

describe("claudeOptions", () => {
  it("runs in the turn's folder, without a permission request, and with the token", () => {
    const options = claudeOptions(TURN, { PATH: "/bin" }, TOKEN, [TOKEN]);

    expect(options).toMatchObject({
      model: "claude-sonnet-5-6",
      cwd: "/home/node/sessions/one",
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      includePartialMessages: true,
      env: { PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
    });
  });

  it("refuses the question tool, and has no way to ask, in a turn that cannot", () => {
    const options = claudeOptions(TURN, {}, TOKEN, [TOKEN]);

    expect(options.disallowedTools).toContain("AskUserQuestion");
    expect(options).not.toHaveProperty("canUseTool");
  });

  it("allows the question tool, and a way to ask, in a turn that can", () => {
    const ask: DriverTurn["ask"] = () => Promise.resolve({ outcome: QuestionOutcome.timedOut });
    const options = claudeOptions({ ...TURN, ask }, {}, TOKEN, [TOKEN]);

    expect(options.disallowedTools).not.toContain("AskUserQuestion");
    expect(options.canUseTool).toBeTypeOf("function");
  });

  it("asks for the messages of the sub-agents, which Claude Code does not give by itself", () => {
    expect(claudeOptions(TURN, {}, TOKEN, [TOKEN])).toMatchObject({ forwardSubagentText: true });
  });

  it("applies the profile", () => {
    const profile = {
      settings: { effort: Effort.low },
      soul: undefined,
      subagents: [],
      folder: "/p",
    };

    expect(claudeOptions({ ...TURN, profile }, {}, TOKEN, [TOKEN])).toMatchObject({
      effort: "low",
      plugins: [{ type: "local", path: "/p" }],
    });
  });
});
