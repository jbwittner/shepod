/** What the drafts need of the browser's storage; any of its methods may throw. */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** What is being written: the text, the model picked on the page and, for a new conversation, its agent. */
export type DraftContent = { text: string; model?: string; agent?: string };

/** A draft of the storage, with the date of its save in milliseconds. */
export type StoredDraft = DraftContent & { savedAt: number };

/** The id under which the draft of the new conversation is kept, instead of a conversation's. */
export const NEW_CONVERSATION_DRAFT = "new";

/** Start of the key of every draft in the browser's storage. */
const DRAFT_KEY_PREFIX = "shepod.draft.";

/** Age from which a draft is removed: 30 days. */
const MAX_DRAFT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** How many drafts are kept at most. */
const MAX_DRAFTS = 50;

/** The date given to a damaged draft, so that it counts as the oldest one. */
const DAMAGED_DRAFT_DATE = 0;

/** The key of a draft, and when it was saved. */
type DatedKey = { key: string; savedAt: number };

/** The key in the storage of the draft of this conversation, or of NEW_CONVERSATION_DRAFT. */
export function draftKey(id: string): string {
  return `${DRAFT_KEY_PREFIX}${id}`;
}

/** The draft that this value of the storage holds; undefined when there is none or when it is damaged. */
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
    }
  } catch {
    // Not JSON: a damaged entry reads as no draft.
  }
  return draft;
}

/** True when this saved value has the fields of a draft; it may have others. */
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
    draft = parseDraft(storage.getItem(draftKey(id)));
  } catch {
    // A browser can block the storage: the input opens empty.
  }
  return draft;
}

/**
 * Saves this draft, or removes it when its text is empty. A full storage loses its oldest drafts first;
 * false when it still refuses.
 */
export function saveDraft(
  storage: DraftStorage,
  id: string,
  content: DraftContent,
  now: number,
): boolean {
  let isSaved = true;
  if (content.text === "") {
    clearDraft(storage, id);
  } else {
    const key = draftKey(id);
    const draft: StoredDraft = { ...content, savedAt: now };
    const value = JSON.stringify(draft);
    isSaved = tryToWrite(storage, key, value);
    if (!isSaved) {
      const others = listDrafts(storage).filter((other) => other.key !== key);
      for (const oldest of others) {
        if (!isSaved) {
          removeEntry(storage, oldest.key);
          isSaved = tryToWrite(storage, key, value);
        }
      }
    }
  }
  return isSaved;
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

/** Removes the draft of this conversation; a storage that throws is ignored. */
export function clearDraft(storage: DraftStorage, id: string): void {
  removeEntry(storage, draftKey(id));
}

/** Removes the drafts of every conversation, and nothing else; a storage that throws is ignored. */
export function clearEveryDraft(storage: DraftStorage): void {
  for (const key of listDraftKeys(storage)) {
    removeEntry(storage, key);
  }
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
function listDrafts(storage: DraftStorage): DatedKey[] {
  let drafts: DatedKey[] = [];
  try {
    drafts = listDraftKeys(storage).map((key) => {
      const draft = parseDraft(storage.getItem(key));
      return { key, savedAt: draft?.savedAt ?? DAMAGED_DRAFT_DATE };
    });
  } catch {
    // A draft that cannot be read is not a damaged one: none is listed, so that none is removed.
  }
  return drafts.sort((one, other) => one.savedAt - other.savedAt);
}
