import type { Attachment } from "@jbwittner/shepod-common";

/** A message that is not sent: its text, and its files, which the core has already. */
export type DraftMessage = { text: string; attachments?: Attachment[] };

/** What separates a text put back from the one written since: a blank line. */
const TEXT_SEPARATOR = "\n\n";

/** Whether this message has neither a text nor a file. */
export function isEmptyMessage({ text, attachments = [] }: DraftMessage): boolean {
  return text === "" && attachments.length === 0;
}

/** Whether both have the same text and the same files, in the same order. */
export function isSameMessage(one: DraftMessage, other: DraftMessage): boolean {
  return one.text === other.text && attachmentIds(one) === attachmentIds(other);
}

/** The ids of the files of this message, in their order, as one text. */
function attachmentIds({ attachments = [] }: DraftMessage): string {
  return attachments.map((attachment) => attachment.id).join();
}

/** Both texts with a blank line between, or the only one that is not empty. */
export function joinTexts(before: string, after: string): string {
  let joined = `${before}${TEXT_SEPARATOR}${after}`;
  if (before === "") {
    joined = after;
  } else if (after === "") {
    joined = before;
  }
  return joined;
}

/** Both messages as one: their texts, and the files of both, each one once. */
export function joinMessages(before: DraftMessage, after: DraftMessage): DraftMessage {
  const joined: DraftMessage = { text: joinTexts(before.text, after.text) };
  const attachments = new Map<string, Attachment>();
  for (const attachment of [...(before.attachments ?? []), ...(after.attachments ?? [])]) {
    attachments.set(attachment.id, attachment);
  }
  if (attachments.size > 0) {
    joined.attachments = [...attachments.values()];
  }
  return joined;
}
