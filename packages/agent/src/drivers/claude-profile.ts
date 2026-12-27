import type { Options } from "@anthropic-ai/claude-agent-sdk";

import type { DriverProfile } from "../turns/agent-driver.ts";

/** The options of the SDK that depend on the profile, for a turn with this model. */
export function profileOptions(profile: DriverProfile | undefined, model: string): Options {
  const systemPrompt: Extract<Options["systemPrompt"], { type: "preset" }> = {
    type: "preset",
    preset: "claude_code",
  };
  const options: Options = { settingSources: ["project"], systemPrompt, model };
  if (profile !== undefined) {
    const { effort, maxTurns } = profile.settings;
    if (profile.soul !== undefined) {
      systemPrompt.append = profile.soul;
    }
    // Otherwise a conversation keeps the instructions of its first turn for ever.
    systemPrompt.snapshot = false;
    options.plugins = [{ type: "local", path: profile.folder }];
    options.effort = effort;
    if (maxTurns !== undefined) {
      options.maxTurns = maxTurns;
    }
  }
  return options;
}
