import type { Question } from "@jbwittner/shepod-common";

/** What a key press says about choosing an option, as the browser gives it. */
export type OptionKeyPress = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">;

/** The keys that choose an option: the digit is its position. */
const OPTION_KEY = /^[1-9]$/;

/** A selection with nothing chosen: one empty list of labels for each question. */
export function emptySelection(questions: Question[]): string[][] {
  return questions.map(() => []);
}

/** The selection once this label of this question is chosen; the one given is not changed. */
export function choose(
  selection: string[][],
  questions: Question[],
  index: number,
  label: string,
): string[][] {
  const isMultiple = questions[index]?.isMultiple;
  return selection.map((chosen, position) => {
    let next = chosen;
    if (position === index) {
      if (!isMultiple) {
        next = [label];
      } else if (chosen.includes(label)) {
        next = chosen.filter((other) => other !== label);
      } else {
        next = [...chosen, label];
      }
    }
    return next;
  });
}

/** Whether every question has a choice, which a question without options never gets. */
export function isComplete(selection: string[][]): boolean {
  return selection.every((chosen) => chosen.length > 0);
}

/** Whether choosing an option sends the answer: one question, with options, of which one is taken. */
export function answersAtOnce(questions: Question[]): boolean {
  const isAlone = questions.length === 1;
  const takesOne = questions.every((one) => !one.isMultiple && one.options.length > 0);
  return isAlone && takesOne;
}

/** The label this key chooses, from 1; undefined while typing, with a modifier or past the options. */
export function optionOfKey(
  event: OptionKeyPress,
  isTyping: boolean,
  questions: Question[],
): string | undefined {
  let label: string | undefined;
  const hasModifier = event.altKey || event.ctrlKey || event.metaKey;
  const isChoice = !isTyping && !hasModifier && OPTION_KEY.test(event.key);
  if (isChoice && answersAtOnce(questions)) {
    label = questions[0]?.options[Number(event.key) - 1]?.label;
  }
  return label;
}
