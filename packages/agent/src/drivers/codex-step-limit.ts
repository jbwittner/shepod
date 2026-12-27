/** The items of Codex that tell whether a step ends with an answer. */
const StepItem = {
  message: "agentMessage",
  reasoning: "reasoning",
  compaction: "contextCompaction",
} as const;

/** What is known of the step in progress of one thread. */
type StepState = {
  /** The tokens of the thread at the last usage said: Codex may say the same one again. */
  lastTotal: number | undefined;
  /** True while Codex summarizes the history: these answers of the model are not steps. */
  isCompacting: boolean;
  /** True while an answer is the last thing that the step in progress did. */
  hasAnswered: boolean;
};

/**
 * Counts the steps of a turn, each being one answer of the model with its tools, up to a limit. Those
 * of its sub-agents count too, each given with its thread: Codex cannot limit them.
 */
export class CodexStepLimit {
  readonly #maxSteps: number;
  #steps = 0;
  /** By thread; undefined is that of the turn itself. */
  readonly #states = new Map<string | undefined, StepState>();
  #isReached = false;

  /** A turn that may take this many steps. */
  constructor(maxSteps: number) {
    this.#maxSteps = maxSteps;
  }

  /**
   * True once the turn needs more steps than it may take. An answer in the last step does not: it
   * usually ends the turn, unless another step follows.
   */
  get isReached(): boolean {
    return this.#isReached;
  }

  /** Notes that an item of this type started. */
  startItem(type: string, subagent?: string): void {
    const state = this.#stateOf(subagent);
    if (type === StepItem.compaction) {
      state.isCompacting = true;
    } else {
      if (type !== StepItem.reasoning) {
        state.hasAnswered = false;
      }
      if (this.#steps >= this.#maxSteps) {
        this.#isReached = true;
      }
    }
  }

  /** Notes that an item of this type is complete. */
  completeItem(type: string, subagent?: string): void {
    const state = this.#stateOf(subagent);
    if (type === StepItem.compaction) {
      state.isCompacting = false;
    } else if (type === StepItem.message) {
      state.hasAnswered = true;
    }
  }

  /** Notes the tokens of the thread, which Codex says at the end of each step, after its tools. */
  endStep(total: number, subagent?: string): void {
    const state = this.#stateOf(subagent);
    const isStep = !state.isCompacting && total !== state.lastTotal;
    state.lastTotal = total;
    if (isStep) {
      this.#steps += 1;
      // The answer of a sub-agent ends nothing: its agent still has to read it.
      const isAnswerOfTurn = subagent === undefined && state.hasAnswered;
      const isLastAnswer = this.#steps === this.#maxSteps && isAnswerOfTurn;
      if (this.#steps >= this.#maxSteps && !isLastAnswer) {
        this.#isReached = true;
      }
      state.hasAnswered = false;
    }
  }

  /** The state of this thread, a new one the first time. */
  #stateOf(subagent: string | undefined): StepState {
    const state = this.#states.get(subagent) ?? {
      lastTotal: undefined,
      isCompacting: false,
      hasAnswered: false,
    };
    this.#states.set(subagent, state);
    return state;
  }
}
