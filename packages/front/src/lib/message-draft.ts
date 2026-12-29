import type { Attachment } from "@jbwittner/shepod-common";

import { attachmentsProblem } from "./attachments.ts";
import { messageProblem } from "./conversations.ts";
import { type DraftMessage, joinMessages } from "./draft-message.ts";

/** The message being written: its text and files, whether it is being sent, and why the last send was refused. */
export type Draft = {
  text: string;
  /** The files that the core has already, those being sent included. */
  attachments: Attachment[];
  /** The files that leave with the message being sent; none with an answer, nor when nothing is sent. */
  sentFiles: Attachment[];
  isSending: boolean;
  refusal: string | undefined;
  /** The messages taken back during a send, shown once it settles; empty without any. */
  takenBack: DraftMessage;
};

/** A draft before anything is written, and once its message is sent. */
export const EMPTY_DRAFT: Draft = {
  text: "",
  attachments: [],
  sentFiles: [],
  isSending: false,
  refusal: undefined,
  takenBack: { text: "" },
};

/** The draft with this new text; the refusal of the previous one goes away. */
export function writeDraft(draft: Draft, text: string): Draft {
  return { ...draft, text, refusal: undefined };
}

/** The draft with this message instead of its own. */
export function replaceMessage(draft: Draft, { text, attachments = [] }: DraftMessage): Draft {
  return { ...writeDraft(draft, text), attachments };
}

/** The draft with this file after its others. */
export function attach(draft: Draft, attachment: Attachment): Draft {
  return { ...draft, attachments: [...draft.attachments, attachment], refusal: undefined };
}

/** The draft without this file, which its last refusal may be about. */
export function detach(draft: Draft, id: string): Draft {
  const attachments = draft.attachments.filter((attachment) => attachment.id !== id);
  return { ...draft, attachments, refusal: undefined };
}

/** Whether the draft can be sent now, with its files or without them, and is not being sent already. */
export function canSend(draft: Draft, sendsFiles = true): boolean {
  const areFilesFine = !sendsFiles || attachmentsProblem(draft.attachments) === undefined;
  return !draft.isSending && messageProblem(draft.text) === undefined && areFilesFine;
}

/** The draft once it is being sent; the same draft when it cannot be, so that it is sent only once. */
export function submitDraft(draft: Draft, sendsFiles = true): Draft {
  let next = draft;
  if (canSend(draft, sendsFiles)) {
    const sentFiles = sendsFiles ? draft.attachments : [];
    next = { ...draft, sentFiles, isSending: true, refusal: undefined };
  }
  return next;
}

/** The draft with this message before the one being written; while one is sent, it waits for the answer. */
export function putBack(draft: Draft, message: DraftMessage): Draft {
  let next: Draft;
  if (draft.isSending) {
    next = { ...draft, takenBack: joinMessages(message, draft.takenBack) };
  } else {
    next = replaceMessage(draft, joinMessages(message, draft));
  }
  return next;
}

/** The message that the browser must keep: the one shown, after those taken back that wait. */
export function messageToKeep(draft: Draft): DraftMessage {
  return joinMessages(draft.takenBack, draft);
}

/**
 * The draft once the core answered: empty when it is sent, but for the files that did not leave with it,
 * or as it was, and why it was refused. The messages taken back meanwhile come first.
 */
export function settleDraft(draft: Draft, refusal: string | undefined): Draft {
  let next: Draft;
  if (refusal === undefined) {
    const sentIds = draft.sentFiles.map((attachment) => attachment.id);
    const attachments = draft.attachments.filter((one) => !sentIds.includes(one.id));
    const left = joinMessages(draft.takenBack, { text: "", attachments });
    next = replaceMessage(EMPTY_DRAFT, left);
  } else {
    next = { ...replaceMessage(EMPTY_DRAFT, messageToKeep(draft)), refusal };
  }
  return next;
}
