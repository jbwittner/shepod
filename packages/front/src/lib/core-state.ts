import { CorePath, ReadySchema, ReadyStatus } from "@jbwittner/shepod-common";

import type { Fetcher } from "./session.ts";

/** What the front end shows about the core. */
export const CoreState = {
  checking: "checking…",
  ready: "ready",
  shuttingDown: "shutting down",
  databaseUnavailable: "database unavailable",
  unreachable: "unreachable",
} as const;

/** One of the values of CoreState. */
export type CoreStateValue = (typeof CoreState)[keyof typeof CoreState];

/** The core state to show from the body of /readyz; unreachable when it breaks the contract. */
export function coreStateFromReadyz(body: unknown): CoreStateValue {
  let state: CoreStateValue;
  const ready = ReadySchema.safeParse(body);
  if (!ready.success) {
    state = CoreState.unreachable;
  } else if (ready.data.status === ReadyStatus.ready) {
    state = CoreState.ready;
  } else if (ready.data.status === ReadyStatus.databaseUnavailable) {
    state = CoreState.databaseUnavailable;
  } else {
    state = CoreState.shuttingDown;
  }
  return state;
}

/** Asks the core whether it is ready; unreachable when it does not answer. */
export async function readCoreState(fetcher: Fetcher): Promise<CoreStateValue> {
  let state: CoreStateValue = CoreState.unreachable;
  try {
    const response = await fetcher(CorePath.readyz);
    state = coreStateFromReadyz(await response.json());
  } catch {
    // The core could not be reached, or a proxy answered for it: it stays unreachable.
  }
  return state;
}
