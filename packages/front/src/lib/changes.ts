import {
  ApiErrorSchema,
  type ChangedFileName,
  type Changes,
  ChangesSchema,
  ConversationPath,
  type FileDiff,
  FileDiffSchema,
  HttpStatus,
  type Loss,
  LossSchema,
} from "@jbwittner/shepod-common";

import type { Fetcher } from "./session.ts";

/** What a read gave: what the core answered, or why there is nothing, in words for the user. */
export type ChangesRead<T> = { ok: true; value: T } | { ok: false; message: string };

/** What reads an answer: a schema of the contract. */
type AnswerSchema<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
};

/** Shown when the core did not answer, or a proxy answered for it. */
const UNREACHABLE_MESSAGE = "The core cannot be reached. Try again in a moment.";

/** Shown when the core and the page are not of the same version. */
const NOT_UNDERSTOOD_MESSAGE =
  "The core gave an answer this page does not understand. Reload the page.";

/** What changed in the folder of this conversation. Never throws. */
export function readChanges(id: string, fetcher: Fetcher): Promise<ChangesRead<Changes>> {
  return read(ConversationPath.changes(encodeURIComponent(id)), ChangesSchema, fetcher);
}

/** The diff of this file of the conversation's folder. Never throws. */
export function readFileDiff(
  id: string,
  file: ChangedFileName,
  fetcher: Fetcher,
): Promise<ChangesRead<FileDiff>> {
  return read(ConversationPath.fileDiff(encodeURIComponent(id), file), FileDiffSchema, fetcher);
}

/** What the deletion of this conversation would lose for good. Never throws. */
export function readLoss(id: string, fetcher: Fetcher): Promise<ChangesRead<Loss>> {
  return read(ConversationPath.loss(encodeURIComponent(id)), LossSchema, fetcher);
}

/** Reads this path of the core, whose answer follows this schema. */
async function read<T>(
  path: string,
  schema: AnswerSchema<T>,
  fetcher: Fetcher,
): Promise<ChangesRead<T>> {
  let result: ChangesRead<T> = { ok: false, message: UNREACHABLE_MESSAGE };
  try {
    const response = await fetcher(path);
    const body: unknown = await response.json();
    const value = schema.safeParse(body);
    const refusal = ApiErrorSchema.safeParse(body);
    if (response.status === HttpStatus.ok && value.success) {
      result = { ok: true, value: value.data };
    } else if (response.status === HttpStatus.ok) {
      result = { ok: false, message: NOT_UNDERSTOOD_MESSAGE };
    } else if (refusal.success) {
      result = { ok: false, message: refusal.data.message };
    }
  } catch {
    // No answer, or one that is not JSON: a proxy answered for the core.
  }
  return result;
}
