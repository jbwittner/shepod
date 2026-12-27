import {
  AgentEventKind,
  isFinalEvent,
  log,
  MessageType,
  RESUMED_TURNS_MAX,
  type ResumedTurn,
  type TurnAck,
  type TurnEvent,
  TURNS_RESUME_TIMEOUT_MS,
  withoutDetails,
} from "@jbwittner/shepod-common";

/** Most events of a turn sent and not acknowledged: the core never has more of them to write. */
const IN_FLIGHT_MAX = 500;

/** Most bytes kept for the core, all turns together. */
const KEPT_BYTES_MAX = 16 * 1024 * 1024;

/** Past this number of bytes kept, an event loses its details: they must never cost a turn. */
const DETAILS_BYTES_MAX = KEPT_BYTES_MAX / 2;

/** What the user reads when a turn was stopped because the core did not take its events. */
const LOST_TOO_LONG_MESSAGE = "The connection to the core was lost for too long, turn stopped.";

/** What the runner says of a turn, before the outbox numbers it. */
export type TurnReport = Omit<TurnEvent, "sequence">;

/** What the outbox needs: a way to the core, and to the turns. */
export type TurnOutboxOptions = {
  /** Sends an event to the core; false when no welcomed connection is open. */
  send: (event: TurnEvent) => boolean;
  /** Stops the work of a turn that is no longer followed: what it still reports is dropped. */
  stopTurn: (turnId: string) => void;
  /** Stops every turn, and any connection whose hello already named them. */
  onGiveUp: () => void;
};

/** An event kept until the core acknowledges it, with its size in bytes. */
type KeptEvent = { event: TurnEvent; size: number };

/** A turn that runs, or whose events are not all acknowledged. */
type HeldTurn = {
  /** Those not acknowledged, in order: the last one has the number lastNumber. */
  events: KeptEvent[];
  lastNumber: number;
  /** The number of the last event sent on the present connection. */
  lastSent: number;
  hasFinalEvent: boolean;
};

/**
 * What the turns report, numbered and kept until the core has stored it: a cut or a restart of the core
 * loses nothing. Past a time without the core, every turn is given up.
 */
export class TurnOutbox {
  readonly #options: TurnOutboxOptions;
  /** By turn, the oldest first. */
  readonly #turns = new Map<string, HeldTurn>();
  /** The turns whose work was stopped for lack of a core: they never run again. */
  readonly #givenUp = new Set<string>();
  /** The turns that the last hello named: its welcome tells about no other. */
  #named: string[] = [];
  #isWelcomed = false;
  #keptBytes = 0;
  #timer: NodeJS.Timeout | undefined;

  /** An outbox that holds no turn, and waits for a first welcome. */
  constructor(options: TurnOutboxOptions) {
    this.#options = options;
  }

  /**
   * Holds a turn that the core gives, before it runs; false when it must not run: it is held already,
   * or it was given up, which the core is then told.
   */
  open(turnId: string): boolean {
    const isKnown = this.#turns.has(turnId);
    const wasGivenUp = this.#givenUp.has(turnId);
    if (!isKnown) {
      this.#turns.set(turnId, { events: [], lastNumber: 0, lastSent: 0, hasFinalEvent: false });
    }
    if (wasGivenUp && !isKnown) {
      this.#fail(turnId);
    }
    return !isKnown && !wasGivenUp;
  }

  /** Numbers and keeps what a turn reports, then sends it if it can; drops it when empty or once the turn is over. */
  add(report: TurnReport): void {
    const { turnId, event } = report;
    const turn = this.#turns.get(turnId);
    // The core stores no empty text: it would never acknowledge it.
    const isEmpty = event.kind === AgentEventKind.textDelta && event.text === "";
    if (turn !== undefined && !turn.hasFinalEvent && !isEmpty) {
      const numbered: TurnEvent = { ...report, sequence: turn.lastNumber + 1 };
      let size = Buffer.byteLength(JSON.stringify(numbered));
      if (this.#keptBytes + size > DETAILS_BYTES_MAX) {
        numbered.event = withoutDetails(event);
        size = Buffer.byteLength(JSON.stringify(numbered));
      }
      const isFinal = isFinalEvent(event);
      if (this.#keptBytes + size > KEPT_BYTES_MAX && !isFinal) {
        log("warn", "a turn was stopped: the core does not take its events", { turnId });
        // In this order: what the stop makes the turn report comes after its final event.
        this.#fail(turnId);
        this.#options.stopTurn(turnId);
      } else {
        turn.events.push({ event: numbered, size });
        turn.lastNumber = numbered.sequence;
        turn.hasFinalEvent = isFinal;
        this.#keptBytes += size;
        this.#sendWaiting(turn);
      }
    }
  }

  /** Forgets the events that the core has settled, and sends those that waited for their place. */
  acknowledge({ turnId, sequence }: TurnAck): void {
    const turn = this.#turns.get(turnId);
    if (turn !== undefined) {
      this.#settle(turnId, turn, sequence);
      this.#sendWaiting(turn);
    }
  }

  /** The turns that the hello of a new connection names: the newest ones, as many as it can. */
  turnsToName(): string[] {
    this.#named = [...this.#turns.keys()].slice(-RESUMED_TURNS_MAX);
    return this.#named;
  }

  /**
   * Goes on with the turns of the core's welcome, and stops those of the hello that it leaves out.
   * False when the core goes on with a turn that is not held: only a new hello can tell it.
   */
  resume(resumed: ResumedTurn[]): boolean {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#isWelcomed = true;
    const settled = new Map(resumed.map(({ turnId, sequence }) => [turnId, sequence]));
    const isKnown = resumed.every(({ turnId }) => this.#turns.has(turnId));
    for (const turnId of this.#named) {
      const turn = this.#turns.get(turnId);
      if (turn !== undefined && !settled.has(turnId)) {
        this.#forget(turnId, turn);
        this.#options.stopTurn(turnId);
      }
    }
    this.#named = [];
    for (const [turnId, turn] of this.#turns) {
      turn.lastSent = turn.lastNumber - turn.events.length;
      this.#settle(turnId, turn, settled.get(turnId) ?? 0);
      this.#sendWaiting(turn);
    }
    return isKnown;
  }

  /** Keeps every turn after the loss of the connection, and gives them up if no welcome comes in time. */
  lose(): void {
    this.#isWelcomed = false;
    if (this.#timer === undefined) {
      this.#timer = setTimeout(() => {
        this.#timer = undefined;
        this.#giveUp();
      }, TURNS_RESUME_TIMEOUT_MS);
    }
  }

  /** Forgets every turn, whose work then stops; does nothing without a turn. */
  #giveUp(): void {
    if (this.#turns.size > 0) {
      log("warn", "the core did not come back in time: the turns are stopped", {
        turns: this.#turns.size,
      });
      for (const [turnId, turn] of this.#turns) {
        this.#givenUp.add(turnId);
        this.#forget(turnId, turn);
      }
      this.#options.onGiveUp();
    }
  }

  /** Ends this turn as failed, for lack of a core that takes its events. */
  #fail(turnId: string): void {
    const event = { kind: AgentEventKind.failed, message: LOST_TOO_LONG_MESSAGE };
    this.add({ type: MessageType.turnEvent, turnId, event });
  }

  /** Forgets the events of this turn up to this number, and the turn after its final event. */
  #settle(turnId: string, turn: HeldTurn, sequence: number): void {
    const lastSettled = turn.lastNumber - turn.events.length;
    // A number that no event has yet settles only those there are.
    const count = Math.max(Math.min(sequence, turn.lastNumber) - lastSettled, 0);
    for (const { size } of turn.events.splice(0, count)) {
      this.#keptBytes -= size;
    }
    turn.lastSent = Math.max(turn.lastSent, lastSettled + count);
    if (turn.hasFinalEvent && turn.events.length === 0) {
      this.#turns.delete(turnId);
    }
  }

  /** Forgets this turn, whatever it still holds. */
  #forget(turnId: string, turn: HeldTurn): void {
    this.#turns.delete(turnId);
    for (const { size } of turn.events) {
      this.#keptBytes -= size;
    }
  }

  /** Sends the events of this turn that were not sent on this connection, as many as may be in flight. */
  #sendWaiting(turn: HeldTurn): void {
    const lastSettled = turn.lastNumber - turn.events.length;
    const last = Math.min(turn.lastNumber, lastSettled + IN_FLIGHT_MAX);
    let isSending = this.#isWelcomed;
    while (isSending && turn.lastSent < last) {
      const next = turn.events[turn.lastSent - lastSettled];
      isSending = next !== undefined && this.#options.send(next.event);
      if (isSending) {
        turn.lastSent += 1;
      }
    }
  }
}
