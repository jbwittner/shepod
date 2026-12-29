import { type Attachment, AttachmentSchema } from "@jbwittner/shepod-common";

import type { BrowserStorage } from "./browser-storage.ts";
import { type DraftMessage, isEmptyMessage, joinMessages } from "./draft-message.ts";

/** What the drafts need of the browser's storage; any of its methods may throw. */
export type DraftStorage = BrowserStorage;

/** What was chosen for the message: the model picked on the page and, for a new conversation, its agent. */
export type DraftChoice = { model?: string; agent?: string };

/** What is being written: the message, and the choices made for it. */
export type DraftContent = DraftChoice & DraftMessage;

/** A draft of the storage, with the date of its save in milliseconds. */
export type StoredDraft = DraftContent & { savedAt: number };

/** The id under which the draft of the new conversation is kept, instead of a conversation's. */
export const NEW_CONVERSATION_DRAFT = "new";

/** Start of the key of every draft in the browser's storage. */
const DRAFT_KEY_PREFIX = "shepod.draft.";

/** Written, then removed, once every draft is cleared: the storage event tells the other tabs. */
export const DRAFTS_CLEARED_KEY = "shepod.drafts-cleared";

/** The value of DRAFTS_CLEARED_KEY, which nothing reads. */
const DRAFTS_CLEARED_VALUE = "cleared";

/** Age from which a draft is removed: 30 days. */
const MAX_DRAFT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** How many drafts are kept at most. */
const MAX_DRAFTS = 50;

/** The date given to an entry that is no draft, so that it counts as the oldest one. */
const OLDEST_DATE = 0;

/** Written just before a deliberate removal: it tells the other tabs to empty their input. */
const REMOVAL_MARK: StoredDraft = { text: "", savedAt: OLDEST_DATE };

/** An entry of the drafts as the storage holds it, and when it was saved. */
type DraftEntry = { key: string; value: string; savedAt: number };

/** Whether both name the same model and the same agent. */
export function isSameChoice(one: DraftChoice, other: DraftChoice): boolean {
  return one.model === other.model && one.agent === other.agent;
}

/** The key in the storage of the draft of this conversation, or of NEW_CONVERSATION_DRAFT. */
export function draftKey(id: string): string {
  return `${DRAFT_KEY_PREFIX}${id}`;
}

/**
 * The draft that this value of the storage holds; undefined when there is none or when it is damaged.
 * It is empty when a tab is removing the draft on purpose.
 */
export function parseDraft(saved: string | null): StoredDraft | undefined {
  let draft: StoredDraft | undefined;
  try {
    const value: unknown = JSON.parse(saved ?? "null");
    if (isStoredDraft(value)) {
      draft = { text: value.text, savedAt: value.savedAt };
      if (value.model !== undefined) {
        draft.model = value.model;
      }
      if (value.agent !== undefined) {
        draft.agent = value.agent;
      }
      // Apart from the other fields: damaged files must not take the text with them.
      const attachments = parseFiles(value.attachments);
      if (attachments.length > 0) {
        draft.attachments = attachments;
      }
    }
  } catch {
    // Not JSON: a damaged entry reads as no draft.
  }
  return draft;
}

/** The files that this saved value describes; none when one of them is damaged. */
function parseFiles(value: unknown): Attachment[] {
  const files: unknown[] = Array.isArray(value) ? value : [];
  const parsed = files.map((file) => AttachmentSchema.safeParse(file));
  const attachments = parsed.flatMap((file) => (file.success ? [file.data] : []));
  return attachments.length === files.length ? attachments : [];
}

/** True when this saved value has the fields of a draft, whatever its files; it may have others. */
function isStoredDraft(value: unknown): value is StoredDraft {
  let isDraft = false;
  if (typeof value === "object" && value !== null) {
    const fields: Partial<Record<keyof StoredDraft, unknown>> = value;
    isDraft =
      typeof fields.text === "string" &&
      Number.isFinite(fields.savedAt) &&
      isOptionalText(fields.model) &&
      isOptionalText(fields.agent);
  }
  return isDraft;
}

/** True for a text, or for a field that was not saved. */
function isOptionalText(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

/** The saved draft of this conversation; undefined when there is none or when the storage is blocked. */
export function readDraft(storage: DraftStorage, id: string): StoredDraft | undefined {
  let draft: StoredDraft | undefined;
  try {
    const stored = parseDraft(storage.getItem(draftKey(id)));
    // An empty draft stays only when the page died during a removal.
    if (stored !== undefined && !isEmptyMessage(stored)) {
      draft = stored;
    }
  } catch {
    // A browser can block the storage: the input opens empty.
  }
  return draft;
}

/**
 * Saves this draft, or removes it when it is empty. A full storage loses its oldest drafts first;
 * when it still refuses, they are written back and the answer is false.
 */
export function saveDraft(
  storage: DraftStorage,
  id: string,
  content: DraftContent,
  now: number,
): boolean {
  let isSaved = true;
  if (isEmptyMessage(content)) {
    clearDraft(storage, id);
  } else {
    const key = draftKey(id);
    const draft: StoredDraft = { ...content, savedAt: now };
    const value = JSON.stringify(draft);
    isSaved = tryToWrite(storage, key, value);
    if (!isSaved) {
      const removed: DraftEntry[] = [];
      const others = listDrafts(storage).filter((other) => other.key !== key);
      for (const oldest of others) {
        if (!isSaved) {
          removeEntry(storage, oldest.key);
          removed.push(oldest);
          isSaved = tryToWrite(storage, key, value);
        }
      }
      if (!isSaved) {
        for (const entry of removed) {
          tryToWrite(storage, entry.key, entry.value);
        }
      }
    }
  }
  return isSaved;
}

/** Puts this message in the saved draft, before what it holds; false when the storage refuses. */
export function putBackInStore(
  storage: DraftStorage,
  id: string,
  message: DraftMessage,
  now: number,
): boolean {
  const stored = readDraft(storage, id);
  const joined = joinMessages(message, stored ?? { text: "" });
  return saveDraft(storage, id, { ...stored, ...joined }, now);
}

/** Writes this entry; false when the storage refuses. */
function tryToWrite(storage: DraftStorage, key: string, value: string): boolean {
  let isWritten = true;
  try {
    storage.setItem(key, value);
  } catch {
    isWritten = false;
  }
  return isWritten;
}

/** Removes the draft of this conversation, sent or erased, which empties the input of the other tabs too. */
export function clearDraft(storage: DraftStorage, id: string): void {
  const key = draftKey(id);
  tryToWrite(storage, key, JSON.stringify(REMOVAL_MARK));
  removeEntry(storage, key);
}

/** Removes the drafts of every conversation and tells the other tabs; a storage that throws is ignored. */
export function clearEveryDraft(storage: DraftStorage): void {
  for (const key of listDraftKeys(storage)) {
    removeEntry(storage, key);
  }
  // A tab whose text was never saved has no entry whose removal it could notice.
  tryToWrite(storage, DRAFTS_CLEARED_KEY, DRAFTS_CLEARED_VALUE);
  removeEntry(storage, DRAFTS_CLEARED_KEY);
}

/** Whether this change of the storage says that another tab has signed out, and cleared every draft. */
export function areDraftsCleared(event: Pick<StorageEvent, "key" | "newValue">): boolean {
  return event.key === DRAFTS_CLEARED_KEY && event.newValue !== null;
}

/** Removes the drafts older than 30 days, the damaged ones, then the oldest ones beyond 50. */
export function pruneDrafts(storage: DraftStorage, now: number): void {
  const drafts = listDrafts(storage);
  const excess = drafts.length - MAX_DRAFTS;
  for (const [index, draft] of drafts.entries()) {
    const isTooOld = now - draft.savedAt > MAX_DRAFT_AGE_MS;
    const isBeyondLimit = index < excess;
    if (isTooOld || isBeyondLimit) {
      removeEntry(storage, draft.key);
    }
  }
}

/** Removes this entry; a storage that throws is ignored. */
function removeEntry(storage: DraftStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // A blocked storage: there is nothing more to do.
  }
}

/** The keys of every draft; empty when the storage is blocked. */
function listDraftKeys(storage: DraftStorage): string[] {
  const keys: string[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(DRAFT_KEY_PREFIX) === true) {
        keys.push(key);
      }
    }
  } catch {
    // A blocked storage shows no draft.
  }
  return keys;
}

/** Every draft, the oldest first and the damaged ones before; empty when the storage cannot be read. */
function listDrafts(storage: DraftStorage): DraftEntry[] {
  let drafts: DraftEntry[] = [];
  try {
    drafts = listDraftKeys(storage).map((key) => {
      const value = storage.getItem(key) ?? "";
      let savedAt = OLDEST_DATE;
      const draft = parseDraft(value);
      if (draft !== undefined && !isEmptyMessage(draft)) {
        savedAt = draft.savedAt;
      }
      return { key, value, savedAt };
    });
  } catch {
    // A draft that cannot be read is not a damaged one: none is listed, so that none is removed.
  }
  return drafts.sort((one, other) => one.savedAt - other.savedAt);
}
