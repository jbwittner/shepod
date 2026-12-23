// Entry point of the prototype's container: runs the scenario named on the command line.
import { existsSync, readdirSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

import { z } from "zod";

/** A file that Docker creates in every container. */
const CONTAINER_MARKER = "/.dockerenv";

/** The only user the scenarios run as, like an agent. */
const CONTAINER_USER = "node";

/** The folder of the scenarios, one file per scenario. */
const SCENARIOS_DIR = join(import.meta.dirname, "scenarios");

/** The extension of a scenario's file, left out of its name. */
const SCENARIO_EXTENSION = ".ts";

/** The exit code when a scenario did not go as it should. */
const EXIT_CODE_FAILED = 1;

/** What a scenario's module exports: `run` resolves to false when it did not go as it should. */
const ScenarioSchema = z.object({
  run: z.custom<() => Promise<unknown>>((value) => typeof value === "function"),
});

/** Names the scenarios from the files on disk; empty while there is no scenarios folder. */
function listScenarios(): string[] {
  let names: string[] = [];
  if (existsSync(SCENARIOS_DIR)) {
    names = readdirSync(SCENARIOS_DIR)
      .filter((file) => file.endsWith(SCENARIO_EXTENSION))
      .map((file) => file.slice(0, -SCENARIO_EXTENSION.length));
  }
  return names;
}

const isInContainer = existsSync(CONTAINER_MARKER);
const isAgentUser = userInfo().username === CONTAINER_USER;
if (!isInContainer || !isAgentUser) {
  throw new Error(
    "Run this in its container only, as user node: Codex acts without asking (see README.md).",
  );
}

const name = process.argv[2];
const scenarios = listScenarios();
const isUnknownScenario = name === undefined || !scenarios.includes(name);
if (isUnknownScenario) {
  let known = "none yet";
  if (scenarios.length > 0) {
    known = scenarios.join(", ");
  }
  throw new Error(`Unknown scenario. Known scenarios: ${known}.`);
}

const module: unknown = await import(join(SCENARIOS_DIR, `${name}${SCENARIO_EXTENSION}`));
const scenario = ScenarioSchema.parse(module);
const isSuccess = z.boolean().parse(await scenario.run());
if (!isSuccess) {
  process.exitCode = EXIT_CODE_FAILED;
}
