import { type DraftMessage, isEmptyMessage, isSameMessage } from "./draft-message.ts";
import {
  clearDraft,
  type DraftChoice,
  type DraftContent,
  draftKey,
  type DraftStorage,
  isSameChoice,
  parseDraft,
  readDraft,
  saveDraft,
  type StoredDraft,
} from "./draft-store.ts";
import { type Draft, messageToKeep, settleDraft } from "./message-draft.ts";
import type { SignOutState } from "./sign-out-state.ts";

/** What an input without a draft holds. */
const NO_MESSAGE: DraftMessage = { text: "" };

/** How long after the last change the draft is saved. */
const SAVE_DELAY_MS = 300;

/** What a DraftKeeper needs of the input whose draft it keeps. */
export type DraftKeeperOptions = {
  id: string;
  storage: DraftStorage;
  /** Says when the page is being left after a sign-out: nothing is saved then. */
  signOut: SignOutState;
  /** Another tab changed the draft that this one shows unchanged. */
  onFollow: (message: DraftMessage) => void;
  /** Whether the last save was refused. */
  onRefusal: (isRefused: boolean) => void;
};

/** Keeps the draft of one input in the browser's storage, and follows the other tabs that show it. */
export class DraftKeeper {
  private readonly options: DraftKeeperOptions;
  /** The last message that this input read, saved or followed; empty when there is none. */
  private known = NO_MESSAGE;
  /** What was written and is not saved yet, a refused save included. */
  private unsaved: DraftContent | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the input holds a message taken back, neither sent nor emptied since: it follows no other tab. */
  private holdsTakenBack = false;
  /** Whether the input has left the screen: another one may show this draft since. */
  private isClosed = false;

  /** A keeper that has read nothing yet. */
  constructor(options: DraftKeeperOptions) {
    this.options = options;
  }

  /** Reads the draft with which the input opens; undefined when there is none. */
  open(): StoredDraft | undefined {
    const draft = readDraft(this.options.storage, this.options.id);
    this.known = draft ?? NO_MESSAGE;
    return draft;
  }

  /** Takes what the input shows now, and saves it 300 ms after the last change; not after a sign-out. */
  write(content: DraftContent): void {
    this.forgetUnsaved();
    if (!this.options.signOut.isLeaving) {
      this.unsaved = content;
      this.timer = setTimeout(() => {
        this.flush();
      }, SAVE_DELAY_MS);
    }
  }

  /** Saves now what is not saved yet; a refused save is tried again at the next call. */
  flush(): void {
    clearTimeout(this.timer);
    if (this.unsaved !== undefined) {
      let isSaved = this.isAlreadySaved(this.unsaved);
      if (!isSaved) {
        isSaved = saveDraft(this.options.storage, this.options.id, this.unsaved, Date.now());
      }
      if (isSaved) {
        this.known = this.unsaved;
        if (isEmptyMessage(this.unsaved)) {
          this.holdsTakenBack = false;
        }
        this.unsaved = undefined;
      }
      this.options.onRefusal(!isSaved);
    }
  }

  /**
   * Saves at once this content, which holds a message taken back: no other tab replaces it on the screen.
   * Once closed, only in place of the last message that this input saved.
   */
  saveNow(content: DraftContent): void {
    this.holdsTakenBack = true;
    this.replaceOwn(content);
  }

  /** Saves at once this content; once closed, only in place of the last message that this input saved. */
  private replaceOwn(content: DraftContent): void {
    // Another input may have changed the draft since, or a sign-out removed it.
    const stored = readDraft(this.options.storage, this.options.id);
    const isStillItsOwn = this.isKnown(stored);
    if (!this.isClosed || isStillItsOwn) {
      this.write(content);
      this.flush();
    }
  }

  /** Saves what is not saved yet, when the input leaves the screen. */
  close(): void {
    this.flush();
    this.isClosed = true;
  }

  /** Forgets the draft of this message, which the core has taken, and its older version; another one is kept. */
  settleSent(message: DraftMessage): void {
    const isSentUnsaved = this.unsaved !== undefined && isSameMessage(this.unsaved, message);
    // Read again: another tab, or the same conversation opened again, may have saved another message.
    const stored = readDraft(this.options.storage, this.options.id);
    const isOlderVersion = isSentUnsaved && this.isKnown(stored);
    const isStored = stored !== undefined && isSameMessage(stored, message);
    if (isStored || isOlderVersion) {
      clearDraft(this.options.storage, this.options.id);
    }
    if (isSentUnsaved) {
      this.forgetUnsaved();
    }
    if (isSentUnsaved || isSameMessage(this.known, message)) {
      this.known = NO_MESSAGE;
    }
  }

  /**
   * The draft once the core answered its message. What was sent leaves the storage; what was taken back
   * meanwhile stays there, as the files that did not leave, unless another tab has signed out since.
   */
  settle(sending: Draft, refusal: string | undefined, choice: DraftChoice): Draft {
    const isForgotten = this.unsaved === undefined && isEmptyMessage(this.known);
    const settled = settleDraft(sending, refusal);
    const content: DraftContent = { ...choice, ...messageToKeep(settled) };
    const hasTakenBack = !isEmptyMessage(sending.takenBack);
    if (refusal === undefined) {
      this.holdsTakenBack = false;
      if (hasTakenBack || isEmptyMessage(settled)) {
        this.settleSent({ text: sending.text, attachments: sending.attachments });
      } else if (!isForgotten) {
        // Files are left: they replace the message sent, which no other tab must see leave with them.
        this.replaceOwn(content);
      }
    }
    if (hasTakenBack && !isForgotten) {
      this.saveNow(content);
    }
    return settled;
  }

  /**
   * Takes the message that another tab saved, sent or erased, unless the user has changed this one since,
   * or a message was taken back here, which is nowhere else.
   */
  follow(event: Pick<StorageEvent, "key" | "newValue">): void {
    // A plain removal has no value: it made room or cleared the storage, and the message on the screen stays.
    const announced = parseDraft(event.newValue);
    if (announced !== undefined && event.key === draftKey(this.options.id)) {
      const hasTypedSince = this.unsaved !== undefined && !this.isKnown(this.unsaved);
      const stored = readDraft(this.options.storage, this.options.id);
      // An event may come late, after a newer save of this tab.
      const isStillTrue = isSameMessage(stored ?? NO_MESSAGE, announced);
      const isNew = !this.isKnown(announced);
      const isFollowing = !hasTypedSince && !this.holdsTakenBack;
      if (isFollowing && isStillTrue && isNew) {
        this.forgetUnsaved();
        this.known = announced;
        this.options.onFollow(announced);
      }
    }
  }

  /** Forgets what was typed here before a sign-out, in this tab or in another one. */
  forgetAfterSignOut(): void {
    this.forgetUnsaved();
    // This tab may have saved its text again in the instant before it learned of the sign-out.
    const stored = readDraft(this.options.storage, this.options.id);
    if (this.isKnown(stored)) {
      clearDraft(this.options.storage, this.options.id);
    }
    this.known = NO_MESSAGE;
  }

  /** Whether this draft is there, with the last message that this input read, saved or followed. */
  private isKnown(draft: DraftMessage | undefined): boolean {
    return draft !== undefined && isSameMessage(draft, this.known);
  }

  /** Whether the storage holds this content already; an empty one needs no save when there is none to remove. */
  private isAlreadySaved(content: DraftContent): boolean {
    let isSaved: boolean;
    const stored = readDraft(this.options.storage, this.options.id);
    if (!isEmptyMessage(content)) {
      isSaved = stored !== undefined && isSameContent(content, stored);
    } else {
      // Not followed while a message taken back was here: emptying that one must not remove the other tab's.
      const isOtherTabs = this.holdsTakenBack && !this.isKnown(stored);
      isSaved = isEmptyMessage(this.known) || isOtherTabs;
    }
    return isSaved;
  }

  /** Cancels the save that waits, if any. */
  private forgetUnsaved(): void {
    clearTimeout(this.timer);
    this.unsaved = undefined;
  }
}

/** Whether both hold the same message and the same choices. */
function isSameContent(one: DraftContent, other: DraftContent): boolean {
  return isSameMessage(one, other) && isSameChoice(one, other);
}
