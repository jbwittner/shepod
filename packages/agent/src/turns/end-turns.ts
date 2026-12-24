import { log } from "@jbwittner/shepod-common";

import { waitAtMost } from "../drivers/wait-at-most.ts";
import type { AgentDriver } from "./agent-driver.ts";
import { describeError } from "./describe-error.ts";
import type { TurnRunner } from "./turn-runner.ts";

/**
 * Stops the turns, then closes their driver, when the agent shuts down. Both are given up after this
 * time or when they fail, which is logged: never rejects, so that what follows always runs.
 */
export async function endTurns(
  runner: Pick<TurnRunner, "stopAll">,
  driver: Pick<AgentDriver, "close">,
  timeoutMs: number,
): Promise<void> {
  try {
    const end = runner.stopAll().then(() => driver.close());
    const haveEnded = await waitAtMost(end, timeoutMs);
    if (!haveEnded) {
      log("warn", "the turns did not end in time: the shutdown goes on");
    }
  } catch (error: unknown) {
    // Without its message, which may quote a conversation.
    log("error", "the turns were not ended", { error: describeError(error).name });
  }
}
