import { messageProblem } from "./conversations.ts";
import { joinTexts } from "./draft-store.ts";

/** The message being written: its text, whether it is being sent, and why the last send was refused. */
export type Draft = {
  text: string;
  isSending: boolean;
  refusal: string | undefined;
  /** The text of the messages taken back during a send, shown once it settles; empty without any. */
  takenBack: string;
};

/** A draft before anything is written, and once its message is sent. */
export const EMPTY_DRAFT: Draft = { text: "", isSending: false, refusal: undefined, takenBack: "" };

/** The draft with this new text; the refusal of the previous one goes away. */
export function writeDraft(draft: Draft, text: string): Draft {
  return { ...draft, text, refusal: undefined };
}

/** Whether the draft can be sent now: its text can be, and it is not being sent already. */
export function canSend(draft: Draft): boolean {
  return !draft.isSending && messageProblem(draft.text) === undefined;
}

/** The draft once it is being sent; the same draft when it cannot be, so that it is sent only once. */
export function submitDraft(draft: Draft): Draft {
  let next = draft;
  if (canSend(draft)) {
    next = { ...draft, isSending: true, refusal: undefined };
  }
  return next;
}

/** The draft with this text before the one being written; while a message is sent, it waits for the answer. */
export function putBack(draft: Draft, text: string): Draft {
  let next: Draft;
  if (draft.isSending) {
    next = { ...draft, takenBack: joinTexts(text, draft.takenBack) };
  } else {
    next = writeDraft(draft, joinTexts(text, draft.text));
  }
  return next;
}

/** The text that the browser must keep: the one shown, after those taken back that wait. */
export function textToKeep(draft: Draft): string {
  return joinTexts(draft.takenBack, draft.text);
}

/**
 * The draft once the core answered: empty when it is sent, or its text and why it was refused. The
 * texts taken back meanwhile come first.
 */
export function settleDraft(draft: Draft, refusal: string | undefined): Draft {
  let next: Draft = { ...EMPTY_DRAFT, text: draft.takenBack };
  if (refusal !== undefined) {
    next = { ...EMPTY_DRAFT, text: textToKeep(draft), refusal };
  }
  return next;
}
