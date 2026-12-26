/** The items of Codex that tell what a step does; every other one but the reasoning is a tool. */
const StepItem = {
  message: "agentMessage",
  reasoning: "reasoning",
  compaction: "contextCompaction",
} as const;

/** Counts the steps of a turn, each being one answer of the model with its tools, up to a limit. */
export class CodexStepLimit {
  readonly #maxSteps: number;
  #steps = 0;
  /** The tokens of the thread at the last usage said: Codex may say the same one again. */
  #lastTotal: number | undefined;
  /** True while Codex summarizes the history: these answers of the model are not steps. */
  #isCompacting = false;
  /** What the step in progress did so far. */
  #hasAnswered = false;
  #hasUsedTool = false;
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
  startItem(type: string): void {
    if (type === StepItem.compaction) {
      this.#isCompacting = true;
    } else {
      if (type !== StepItem.message && type !== StepItem.reasoning) {
        this.#hasUsedTool = true;
      }
      if (this.#steps >= this.#maxSteps) {
        this.#isReached = true;
      }
    }
  }

  /** Notes that an item of this type is complete. */
  completeItem(type: string): void {
    if (type === StepItem.compaction) {
      this.#isCompacting = false;
    } else if (type === StepItem.message) {
      this.#hasAnswered = true;
    }
  }

  /** Notes the tokens of the thread, which Codex says at the end of each step, after its tools. */
  endStep(total: number): void {
    const isStep = !this.#isCompacting && total !== this.#lastTotal;
    this.#lastTotal = total;
    if (isStep) {
      this.#steps += 1;
      const mayEndTurn = this.#hasAnswered && !this.#hasUsedTool;
      const isLastAnswer = this.#steps === this.#maxSteps && mayEndTurn;
      if (this.#steps >= this.#maxSteps && !isLastAnswer) {
        this.#isReached = true;
      }
      this.#hasAnswered = false;
      this.#hasUsedTool = false;
    }
  }
}
