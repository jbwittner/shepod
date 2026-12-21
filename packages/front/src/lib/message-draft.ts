import { messageProblem } from "./conversations.ts";

/** The message being written: its text, whether it is being sent, and why the last send was refused. */
export type Draft = { text: string; isSending: boolean; refusal: string | undefined };

/** A draft before anything is written, and once its message is sent. */
export const EMPTY_DRAFT: Draft = { text: "", isSending: false, refusal: undefined };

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

/** The draft once the core answered: empty when it is sent, or its text and why it was refused. */
export function settleDraft(draft: Draft, refusal: string | undefined): Draft {
  let next = EMPTY_DRAFT;
  if (refusal !== undefined) {
    next = { ...draft, isSending: false, refusal };
  }
  return next;
}
