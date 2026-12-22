/** How the stop of a turn goes, as the page shows it. */
export const StopStatus = { none: "none", stopping: "stopping", refused: "refused" } as const;

/** One of the values of StopStatus. */
export type StopStatusValue = (typeof StopStatus)[keyof typeof StopStatus];

/** The last turn a stop was asked for, and how that stop goes; no turn before the first one. */
export type StopState = { turnId: string | undefined; status: StopStatusValue };

/** The state before any stop. */
export const NO_STOP: StopState = { turnId: undefined, status: StopStatus.none };

/** The state once a stop is asked for this turn; the same state when it is already being stopped. */
export function askStop(state: StopState, turnId: string): StopState {
  let next = state;
  if (stopStatusOf(state, turnId) !== StopStatus.stopping) {
    next = { turnId, status: StopStatus.stopping };
  }
  return next;
}

/**
 * The state once the core answered the stop of this turn: an accepted one goes on until the turn
 * ends. A late answer, about another turn than the one being stopped now, changes nothing.
 */
export function answerStop(state: StopState, turnId: string, isAccepted: boolean): StopState {
  let next = state;
  if (state.turnId === turnId && !isAccepted) {
    next = { turnId, status: StopStatus.refused };
  }
  return next;
}

/** How the stop of this turn goes; none for a turn no stop was asked for, or when no turn runs. */
export function stopStatusOf(state: StopState, turnId: string | undefined): StopStatusValue {
  let status: StopStatusValue = StopStatus.none;
  if (turnId !== undefined && state.turnId === turnId) {
    status = state.status;
  }
  return status;
}
