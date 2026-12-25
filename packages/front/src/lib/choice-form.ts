import type { Question } from "@jbwittner/shepod-common";

import { answersAtOnce, choose, emptySelection, isComplete } from "./question-form.ts";

/** What the card of a question shows: the options chosen, and how their sending goes. */
export type ChoiceView = {
  /** The positions chosen for each question. */
  selection: number[][];
  /** True from the sending to the end of the question, which takes the card away, or to a refusal. */
  isSending: boolean;
  refusal: string | undefined;
};

/** The card before anything is chosen. */
export function emptyChoice(questions: Question[]): ChoiceView {
  return { selection: emptySelection(questions), isSending: false, refusal: undefined };
}

/** Whether the choices can be sent now: every question has one, and they are not being sent already. */
export function canSendChoices({ isSending, selection }: ChoiceView): boolean {
  return !isSending && isComplete(selection);
}

/** What the choices of a question need, and whom they tell what to show. */
export type ChoiceFormOptions = {
  questions: Question[];
  onChange: (view: ChoiceView) => void;
  /** Sends the choices; gives why they were refused, or undefined once they are taken. Never throws. */
  onAnswer: (choices: number[][]) => Promise<string | undefined>;
};

/** Holds the choices of one question's card, and sends them once. */
export class ChoiceForm {
  private readonly options: ChoiceFormOptions;
  private view: ChoiceView;

  /** A form with nothing chosen. */
  constructor(options: ChoiceFormOptions) {
    this.options = options;
    this.view = emptyChoice(options.questions);
  }

  /** Chooses the option at this position, and sends it when nothing else is to be chosen. */
  pick(index: number, option: number): void {
    const { questions } = this.options;
    if (!this.view.isSending) {
      this.change({ selection: choose(this.view.selection, questions, index, option) });
      if (answersAtOnce(questions)) {
        void this.send();
      }
    }
  }

  /** Sends the selection once; the card then waits for the end of the question, or for a refusal. */
  async send(): Promise<void> {
    if (canSendChoices(this.view)) {
      this.change({ isSending: true, refusal: undefined });
      const refusal = await this.options.onAnswer(this.view.selection);
      this.change({ isSending: refusal === undefined, refusal });
    }
  }

  /** Changes these parts of the card. */
  private change(parts: Partial<ChoiceView>): void {
    this.view = { ...this.view, ...parts };
    this.options.onChange(this.view);
  }
}
