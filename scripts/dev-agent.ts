// Runs the agent from its sources with a home of its own, ~/.shepod-dev/<agent>, so that it does not
// pick up your logins nor work in your files by default: no sandbox. It is the agent's `dev` script.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { constants as osConstants, homedir } from "node:os";
import { join } from "node:path";

import { AgentNameSchema } from "../packages/common/src/agent-protocol/hello.ts";

/** Folder of your home that holds the homes of the development agents. */
const DEV_HOMES_FOLDER = ".shepod-dev";

/** The agent when the shell names none: the one of dev.env.example, which this script does not read. */
const DEFAULT_AGENT_NAME = "demo";

/** The agent's Node arguments, relative to its folder; its dev.env is loaded there. */
const AGENT_ARGUMENTS = [
  "--env-file-if-exists=dev.env",
  "--import",
  "../../scripts/register-swc.ts",
  "--conditions=source",
  "--watch",
  "src/main.ts",
];

/**
 * The signal the agent is sent for each one that stops this script. A closed terminal gives SIGHUP,
 * which Node's --watch does not pass on: it would leave the agent running alone.
 */
const FORWARDED_SIGNALS: readonly [received: NodeJS.Signals, sent: NodeJS.Signals][] = [
  ["SIGINT", "SIGINT"],
  ["SIGTERM", "SIGTERM"],
  ["SIGHUP", "SIGTERM"],
];

/** Exit code when the agent's name cannot name its home, or when a signal ended the agent. */
const EXIT_CODE_FAILED = 1;

/** A shell reports the death by a signal as this plus the signal's number. */
const SIGNAL_EXIT_CODE_BASE = 128;

const agentName = process.env["SHEPOD_AGENT_NAME"] ?? DEFAULT_AGENT_NAME;
// The format of an agent's name has no dot nor slash: the home stays in its folder.
if (!AgentNameSchema.safeParse(agentName).success) {
  console.error("✗ SHEPOD_AGENT_NAME must be a name of agent: a-z, 0-9 and hyphens");
  process.exit(EXIT_CODE_FAILED);
}

const home = join(homedir(), DEV_HOMES_FOLDER, agentName);
mkdirSync(home, { recursive: true });

const environment: NodeJS.ProcessEnv = { ...process.env, HOME: home };
// Codex would follow it to your own login. Empty, not deleted: dev.env cannot bring it back.
environment["CODEX_HOME"] = "";
// It leads to your own login too. Deleted: Claude Code could take an empty one for a folder.
delete environment["CLAUDE_CONFIG_DIR"];

console.log(`the home of the agent ${agentName} is ${home}`);
const agent = spawn(process.execPath, AGENT_ARGUMENTS, {
  cwd: join(import.meta.dirname, "..", "packages", "agent"),
  env: environment,
  stdio: "inherit",
});

for (const [received, sent] of FORWARDED_SIGNALS) {
  process.on(received, () => {
    agent.kill(sent);
  });
}

agent.on("exit", (code, signal) => {
  if (code !== null) {
    process.exitCode = code;
  } else if (signal !== null) {
    process.exitCode = SIGNAL_EXIT_CODE_BASE + osConstants.signals[signal];
  } else {
    process.exitCode = EXIT_CODE_FAILED;
  }
});
