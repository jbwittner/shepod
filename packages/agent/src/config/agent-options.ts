import type { AgentStatus } from "@jbwittner/shepod-common";

/** What the agent's root module is built from: functions, so that tests pass their own. */
export type AgentModuleOptions = {
  /** The status given to the core. */
  status: () => AgentStatus;
  /** Names of what the agent misses to work; empty when ready. */
  missing: () => string[];
  /** The agent's core token; undefined when SHEPOD_CORE_TOKEN is not set. */
  readToken: () => string | undefined;
  /** The connection to the core, opened and closed with the application; none in the HTTP tests. */
  connection?: { start(): void; stop(): void } | undefined;
};

/** Injection token of the module's options. */
export const AGENT_OPTIONS = Symbol("AgentModuleOptions");
