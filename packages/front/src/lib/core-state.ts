import { ReadySchema, ReadyStatus } from "@jbwittner/shepod-front-api";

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
