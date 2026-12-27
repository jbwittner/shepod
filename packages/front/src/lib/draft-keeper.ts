import {
  clearDraft,
  type DraftContent,
  draftKey,
  type DraftStorage,
  parseDraft,
  readDraft,
  saveDraft,
  type StoredDraft,
} from "./draft-store.ts";

/** How long after the last change the draft is saved. */
const SAVE_DELAY_MS = 300;

/** What the storage holds when there is no draft. */
const NO_DRAFT: DraftContent = { text: "" };

/** What a DraftKeeper needs of the input whose draft it keeps. */
export type DraftKeeperOptions = {
  id: string;
  storage: DraftStorage;
  /** Another tab changed the draft that this one shows unchanged. */
  onFollow: (text: string) => void;
  /** Whether the last save was refused. */
  onRefusal: (isRefused: boolean) => void;
};

/** Keeps the draft of one input in the browser's storage, and follows the other tabs that show it. */
export class DraftKeeper {
  private readonly options: DraftKeeperOptions;
  /** What the storage holds, as last read, saved or announced by another tab. */
  private known: DraftContent = NO_DRAFT;
  /** What was written and is not saved yet, a refused save included. */
  private unsaved: DraftContent | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** A keeper that has read nothing yet. */
  constructor(options: DraftKeeperOptions) {
    this.options = options;
  }

  /** Reads the draft with which the input opens; undefined when there is none. */
  open(): StoredDraft | undefined {
    const draft = readDraft(this.options.storage, this.options.id);
    this.known = draft ?? NO_DRAFT;
    return draft;
  }

  /** Takes what the input shows now, and saves it 300 ms after the last change. */
  write(content: DraftContent): void {
    this.forgetUnsaved();
    this.unsaved = content;
    this.timer = setTimeout(() => {
      this.flush();
    }, SAVE_DELAY_MS);
  }

  /** Saves now what is not saved yet; a refused save is tried again at the next call. */
  flush(): void {
    clearTimeout(this.timer);
    if (this.unsaved !== undefined) {
      let isSaved = isSameContent(this.unsaved, this.known);
      if (!isSaved) {
        isSaved = saveDraft(this.options.storage, this.options.id, this.unsaved, Date.now());
      }
      if (isSaved) {
        this.known = this.unsaved;
        this.unsaved = undefined;
      }
      this.options.onRefusal(!isSaved);
    }
  }

  /** Forgets the draft of this text, which the core has taken; another text, saved or not yet, is kept. */
  settleSent(text: string): void {
    if (this.unsaved?.text === text) {
      this.forgetUnsaved();
    }
    // Read again: the same conversation, left and opened again, may have saved another text.
    const stored = readDraft(this.options.storage, this.options.id);
    if (stored?.text === text) {
      clearDraft(this.options.storage, this.options.id);
      this.known = NO_DRAFT;
    }
  }

  /** Takes the text that another tab saved or removed, unless the user has typed another one here since. */
  follow(event: Pick<StorageEvent, "key" | "newValue">): void {
    // The key is null when the whole storage was cleared.
    const isThisDraft = event.key === null || event.key === draftKey(this.options.id);
    if (isThisDraft) {
      const stored: DraftContent = parseDraft(event.newValue) ?? NO_DRAFT;
      const hasTypedSince = this.unsaved !== undefined && this.unsaved.text !== this.known.text;
      const isTextTaken = !hasTypedSince && stored.text !== this.known.text;
      this.known = stored;
      if (isTextTaken) {
        this.forgetUnsaved();
        this.options.onFollow(stored.text);
      }
    }
  }

  /** Cancels the save that waits, if any. */
  private forgetUnsaved(): void {
    clearTimeout(this.timer);
    this.unsaved = undefined;
  }
}

/** Whether both hold the same text and the same choices. */
function isSameContent(one: DraftContent, other: DraftContent): boolean {
  return one.text === other.text && one.model === other.model && one.agent === other.agent;
}
