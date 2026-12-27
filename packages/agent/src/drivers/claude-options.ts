import type { Options } from "@anthropic-ai/claude-agent-sdk";

import type { DriverTurn } from "../turns/agent-driver.ts";
import { claudeEnvironment } from "./claude-environment.ts";
import { profileOptions } from "./claude-profile.ts";
import { askUser, disallowedTools } from "./claude-questions.ts";

/**
 * Every option of a Claude turn but its session and its end. scripts/check-read-only.ts uses it too,
 * so that what it proves with the real Claude Code is what the driver runs. Claude gets the token, and
 * its questions show none of the hidden ones.
 */
export function claudeOptions(
  turn: Pick<DriverTurn, "profile" | "model" | "folder" | "ask">,
  environment: NodeJS.ProcessEnv,
  token: string,
  hiddenTokens: readonly string[],
): Options {
  const { profile, model, folder, ask } = turn;
  const canAsk = ask !== undefined;
  const options: Options = {
    ...profileOptions(profile, model, folder, canAsk),
    // The agent's container is the boundary: nobody could answer a permission request.
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    disallowedTools: disallowedTools(canAsk),
    includePartialMessages: true,
    cwd: folder,
    env: claudeEnvironment(environment, token),
  };
  if (ask !== undefined) {
    // Called although the permissions are bypassed: for a question, and a few dangerous commands.
    options.canUseTool = askUser(ask, hiddenTokens);
  }
  return options;
}
