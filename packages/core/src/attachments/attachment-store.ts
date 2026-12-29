import {
  type Attachment,
  ATTACHMENTS_SIZE_MAX,
  type TurnAttachment,
} from "@jbwittner/shepod-common";

/** A stored file with its content. */
export type StoredFile = { attachment: TurnAttachment; content: Buffer };

/** A stored file as a message finds it: the conversation that has it, null before any message does. */
export type FoundAttachment = { attachment: TurnAttachment; conversationId: string | null };

/** Why the files of a message are refused. */
export const AttachmentsRefusal = {
  /** One of them is unknown, or deleted. */
  missing: "missing",
  /** One of them belongs to another conversation. */
  elsewhere: "elsewhere",
  /** They are too large together. */
  tooLarge: "too_large",
} as const;

/** One of the values of AttachmentsRefusal. */
export type AttachmentsRefusalValue = (typeof AttachmentsRefusal)[keyof typeof AttachmentsRefusal];

/** A message cannot have these files; nothing was stored. */
export class AttachmentsRefusedError extends Error {
  readonly reason: AttachmentsRefusalValue;
  /** The file concerned, for the user only: it goes to no log, and is not in the message. */
  readonly fileName: string | undefined;

  /** A refusal for this reason, about this file when there is one to name. */
  constructor(reason: AttachmentsRefusalValue, fileName?: string) {
    super(`the files of the message are refused (${reason})`);
    this.name = "AttachmentsRefusedError";
    this.reason = reason;
    this.fileName = fileName;
  }
}

/** The files that users attach. Every method rejects with StoreUnavailableError while the store cannot be used. */
export abstract class AttachmentStore {
  /** Keeps a new file, which no message has yet. */
  abstract create(attachment: TurnAttachment, content: Buffer): Promise<void>;

  /** Describes a file; undefined when there is none. */
  abstract find(id: string): Promise<TurnAttachment | undefined>;

  /** A file with its content; undefined when there is none. */
  abstract read(id: string): Promise<StoredFile | undefined>;

  /** The same for an agent, which reads only the files of its own conversations. */
  abstract readForAgent(id: string, agent: string): Promise<StoredFile | undefined>;

  /** Deletes a file that no message has; false when there is none. */
  abstract deleteUnsent(id: string): Promise<boolean>;

  /** Deletes the files that no message has and that are older than this date; gives their number. */
  abstract deleteUnsentBefore(date: Date): Promise<number>;
}

/**
 * The files that a message of this conversation names, in its order, among those found in the store.
 * Throws AttachmentsRefusedError when it cannot have them.
 */
export function filesOfMessage(
  ids: string[],
  found: FoundAttachment[],
  conversationId: string,
): TurnAttachment[] {
  const files: TurnAttachment[] = [];
  let size = 0;
  for (const id of ids) {
    const file = found.find(({ attachment }) => attachment.id === id);
    if (file === undefined) {
      throw new AttachmentsRefusedError(AttachmentsRefusal.missing);
    }
    if (file.conversationId !== null && file.conversationId !== conversationId) {
      throw new AttachmentsRefusedError(AttachmentsRefusal.elsewhere, file.attachment.name);
    }
    files.push(file.attachment);
    size += file.attachment.size;
  }
  if (size > ATTACHMENTS_SIZE_MAX) {
    throw new AttachmentsRefusedError(AttachmentsRefusal.tooLarge);
  }
  return files;
}

/** What the front end sees of a file: all but its digest, which only its agent needs. */
export function shownAttachment(attachment: TurnAttachment): Attachment {
  const { id, name, mediaType, size, width, height } = attachment;
  const shown: Attachment = { id, name, mediaType, size };
  if (width !== undefined && height !== undefined) {
    shown.width = width;
    shown.height = height;
  }
  return shown;
}
