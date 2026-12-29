import {
  type Attachment,
  ATTACHMENT_NAME_HEADER,
  AttachmentPath,
  ATTACHMENTS_MAX,
  ATTACHMENTS_SIZE_MAX,
  AttachmentSchema,
  AttachmentType,
  CorePath,
  formatSize,
  HttpStatus,
} from "@jbwittner/shepod-common";

import {
  PROXY_ERROR_STATUSES,
  readBody,
  type SendResult,
  UNREACHABLE_MESSAGE,
} from "./conversations.ts";
import { type Fetcher, SESSION_ENDED_MESSAGE } from "./session.ts";

/** A file of the user, and the name under which it is sent. */
export type NamedFile = { name: string; file: Blob };

/** The type that the core expects of every file: it finds the real one in the bytes. */
const UPLOAD_TYPE = "application/octet-stream";

/** The type under which the page looks for a text in what is pasted. */
const PLAIN_TEXT = "text/plain";

/** The entry that tells, among the types of a drag, that it holds files. */
const FILES_TYPE = "Files";

/** The name that browsers give to every pasted image, and its extension. */
const PASTED_IMAGE_NAME = /^image\.(\w+)$/;

/** The types that the core serves as images; any other file is only downloaded. */
const IMAGE_TYPES: readonly string[] = Object.values(AttachmentType).filter(
  (type) => type !== AttachmentType.other,
);

/** Whether the page can show this file as an image. */
export function isShownImage({ mediaType }: Attachment): boolean {
  return IMAGE_TYPES.includes(mediaType);
}

/** Why a message cannot have all these files, in words for the user; undefined when it can. */
export function attachmentsProblem(files: readonly { size: number }[]): string | undefined {
  let problem: string | undefined;
  const size = files.reduce((total, file) => total + file.size, 0);
  if (files.length > ATTACHMENTS_MAX) {
    problem = `A message takes ${String(ATTACHMENTS_MAX)} files at most.`;
  } else if (size > ATTACHMENTS_SIZE_MAX) {
    problem = `The files of a message take ${formatSize(ATTACHMENTS_SIZE_MAX)} at most in all.`;
  }
  return problem;
}

/** Sends this file to the core, which keeps it for a message; gives why it was refused. Never throws. */
export async function uploadAttachment(
  { name, file }: NamedFile,
  signal: AbortSignal,
  fetcher: Fetcher,
): Promise<SendResult<Attachment>> {
  let result: SendResult<Attachment>;
  try {
    const response = await fetcher(CorePath.attachments, {
      method: "POST",
      headers: {
        "content-type": UPLOAD_TYPE,
        // A name may hold half an emoji, which cannot be encoded.
        [ATTACHMENT_NAME_HEADER]: encodeURIComponent(name.toWellFormed()),
      },
      body: file,
      signal,
    });
    if (response.status === HttpStatus.created) {
      result = await readAttachment(response);
    } else {
      result = { ok: false, message: uploadRefusal(response.status) };
    }
  } catch {
    // A folder, or a file changed since it was chosen, fails like the network does.
    result = { ok: false, message: "This file cannot be read, or the core cannot be reached." };
  }
  return result;
}

/** The file as the core keeps it, read in this answer. */
async function readAttachment(response: Response): Promise<SendResult<Attachment>> {
  let result: SendResult<Attachment>;
  const attachment = AttachmentSchema.safeParse(await readBody(response));
  if (attachment.success) {
    result = { ok: true, value: attachment.data };
  } else {
    const message = "The core gave an answer this page does not understand. Reload the page.";
    result = { ok: false, message };
  }
  return result;
}

/** Why the core, or a proxy before it, refused a file with this status. */
function uploadRefusal(status: number): string {
  let message = "The core refused this file.";
  if (status === HttpStatus.badRequest) {
    // This page always sends what the core expects: only the time or the network can be wrong.
    message =
      "This file did not arrive whole: it has 2 minutes. Try again, or on a faster network.";
  } else if (status === HttpStatus.payloadTooLarge) {
    message = "This file is too large for the core, or for a proxy before it.";
  } else if (status === HttpStatus.unauthorized) {
    message = SESSION_ENDED_MESSAGE;
  } else if (status === HttpStatus.serviceUnavailable) {
    message = "The database is unavailable. Try again in a moment.";
  } else if (PROXY_ERROR_STATUSES.includes(status)) {
    message = UNREACHABLE_MESSAGE;
  }
  return message;
}

/** Asks the core to delete this file, which it only does if no message has it. Never throws. */
export async function removeAttachment(id: string, fetcher: Fetcher): Promise<void> {
  try {
    await fetcher(AttachmentPath.attachment(id), { method: "DELETE" });
  } catch {
    // The core deletes by itself a file that is never sent.
  }
}

/** The ids of the files that the core says it no longer has. Never throws. */
export async function missingAttachments(
  attachments: Attachment[],
  fetcher: Fetcher,
): Promise<string[]> {
  const missing = await Promise.all(
    attachments.map(async ({ id }) => {
      let isMissing = false;
      try {
        const response = await fetcher(AttachmentPath.attachment(id), { method: "HEAD" });
        isMissing = response.status === HttpStatus.notFound;
      } catch {
        // The core could not be reached: nothing says that the file is gone.
      }
      return { id, isMissing };
    }),
  );
  return missing.filter((one) => one.isMissing).map((one) => one.id);
}

/** These files, chosen or dropped, under their own names. */
export function namedFiles(files: ArrayLike<File> | null): NamedFile[] {
  return Array.from(files ?? []).map((file) => ({ name: file.name, file }));
}

/**
 * The files of a paste; none when it has a text too, which is what a spreadsheet's user wants. An image
 * without a name of its own gets one that is not in names, those of the message.
 */
export function pastedFiles(
  clipboard: { files: ArrayLike<File>; getData: (type: string) => string } | null,
  names: readonly string[],
): NamedFile[] {
  const pasted: NamedFile[] = [];
  if (clipboard !== null && clipboard.getData(PLAIN_TEXT) === "") {
    for (const { name, file } of namedFiles(clipboard.files)) {
      const taken = [...names, ...pasted.map((one) => one.name)];
      pasted.push({ name: pastedName(name, taken), file });
    }
  }
  return pasted;
}

/** The name of a pasted file: "pasted-1.png" for an image that the browser named, with the first free number. */
function pastedName(name: string, taken: readonly string[]): string {
  let given = name;
  const extension = PASTED_IMAGE_NAME.exec(name)?.[1];
  if (extension !== undefined) {
    let rank = 1;
    while (taken.some((one) => one.startsWith(`pasted-${String(rank)}.`))) {
      rank += 1;
    }
    given = `pasted-${String(rank)}.${extension}`;
  }
  return given;
}

/** Whether what is dragged over the page holds files, not a text or a link. */
export function carriesFiles(transfer: Pick<DataTransfer, "types"> | null): boolean {
  return transfer?.types.includes(FILES_TYPE) === true;
}
