import { conversationFolder } from "./conversation-folder.ts";

/** End of the name of the folder that holds the files attached to the messages of a conversation. */
const FOLDER_SUFFIX = "--attachments";

/** What a name keeps on the disk: anything else could change the path, a command or a line of a prompt. */
const UNSAFE_CHARACTER = /[^A-Za-z0-9._-]/g;

/** A dot that starts a name, and would hide the file or name a folder above. */
const LEADING_DOT = /^\./;

/** What replaces a character that is not kept, and a name without any. */
const REPLACEMENT = "_";

/** The folder of the files attached to this conversation: beside its own, whose changes may be committed. */
export function attachmentFolder(home: string, conversationId: string): string {
  return `${conversationFolder(home, conversationId)}${FOLDER_SUFFIX}`;
}

/** The name on the disk of a file that the user calls so: safe characters only, never hidden nor empty. */
export function safeFileName(name: string): string {
  let safe = name.replaceAll(UNSAFE_CHARACTER, REPLACEMENT).replace(LEADING_DOT, REPLACEMENT);
  if (safe === "") {
    safe = REPLACEMENT;
  }
  return safe;
}
