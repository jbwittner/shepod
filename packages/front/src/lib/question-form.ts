import { type Question, type QuestionReply, ReplyKind } from "@jbwittner/shepod-common";

/** What a key press says about choosing an option, as the browser gives it. */
export type OptionKeyPress = Pick<
  KeyboardEvent,
  "key" | "altKey" | "ctrlKey" | "metaKey" | "repeat"
>;

/** What the element with the focus says about the keys it takes. */
export type FocusedElement = { tagName: string; isContentEditable?: boolean };

/** The part of a document that says who takes the keys. */
export type KeyPage = {
  activeElement: FocusedElement | null;
  querySelector: (selector: string) => unknown;
};

/** The keys that choose an option: the digit is its position. */
const OPTION_KEY = /^[1-9]$/;

/** The elements in which a key writes or picks a value, as tagName gives them. */
const FIELD_TAGS: readonly string[] = ["INPUT", "TEXTAREA", "SELECT"];

/** Finds a dialog that covers the page. */
const OPEN_DIALOG = "dialog[open]";

/** Between the labels chosen for one question. */
const LABEL_SEPARATOR = ", ";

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

/** Whether a key goes to a field, an editable element or an open dialog, so that it chooses nothing. */
export function isKeyTaken(page: KeyPage): boolean {
  const focused = page.activeElement;
  let isTyping = false;
  if (focused !== null) {
    isTyping = FIELD_TAGS.includes(focused.tagName) || focused.isContentEditable === true;
  }
  return isTyping || page.querySelector(OPEN_DIALOG) !== null;
}

/** The label this key chooses, from 1; undefined when the key is taken, held down or past the options. */
export function optionOfKey(
  event: OptionKeyPress,
  isTaken: boolean,
  questions: Question[],
): string | undefined {
  let label: string | undefined;
  const hasModifier = event.altKey || event.ctrlKey || event.metaKey;
  const isPlainPress = !isTaken && !hasModifier && !event.repeat;
  const isChoice = isPlainPress && OPTION_KEY.test(event.key);
  if (isChoice && answersAtOnce(questions)) {
    label = questions[0]?.options[Number(event.key) - 1]?.label;
  }
  return label;
}

/** The user's reply as the conversation shows it: a line for each question, named when there are several. */
export function replyText(questions: Question[], reply: QuestionReply): string {
  let text: string;
  if (reply.kind === ReplyKind.message) {
    text = reply.text;
  } else {
    const lines = reply.choices.map((labels, index) => {
      let line = labels.join(LABEL_SEPARATOR);
      const header = questions[index]?.header ?? "";
      if (questions.length > 1 && header !== "") {
        line = `${header}: ${line}`;
      }
      return line;
    });
    text = lines.join("\n");
  }
  return text;
}

/** Whether choices can answer these questions; false when one has no option, so that only words can. */
export function isAnsweredByChoices(questions: Question[]): boolean {
  return questions.every((one) => one.options.length > 0);
}
