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
import { type Draft, settleDraft } from "./message-draft.ts";
import type { SignOutState } from "./sign-out-state.ts";

/** How long after the last change the draft is saved. */
const SAVE_DELAY_MS = 300;

/** What a DraftKeeper needs of the input whose draft it keeps. */
export type DraftKeeperOptions = {
  id: string;
  storage: DraftStorage;
  /** Says when the page is being left after a sign-out: nothing is saved then. */
  signOut: SignOutState;
  /** Another tab changed the draft that this one shows unchanged. */
  onFollow: (text: string) => void;
  /** Whether the last save was refused. */
  onRefusal: (isRefused: boolean) => void;
};

/** Keeps the draft of one input in the browser's storage, and follows the other tabs that show it. */
export class DraftKeeper {
  private readonly options: DraftKeeperOptions;
  /** The last text that this input read, saved or followed; empty when there is none. */
  private knownText = "";
  /** What was written and is not saved yet, a refused save included. */
  private unsaved: DraftContent | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the input holds a text taken back, neither sent nor emptied since: it follows no other tab. */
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
    this.knownText = draft?.text ?? "";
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
        this.knownText = this.unsaved.text;
        if (this.unsaved.text === "") {
          this.holdsTakenBack = false;
        }
        this.unsaved = undefined;
      }
      this.options.onRefusal(!isSaved);
    }
  }

  /**
   * Saves at once this content, which holds a text taken back: no other tab replaces it on the screen. Once
   * closed, only in place of the last text that this input saved.
   */
  saveNow(content: DraftContent): void {
    this.holdsTakenBack = true;
    // Another input may have changed the draft since, or a sign-out removed it.
    const stored = readDraft(this.options.storage, this.options.id);
    const isStillItsOwn = stored?.text === this.knownText;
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

  /** Forgets the draft of this text, which the core has taken, and its older version; another text is kept. */
  settleSent(text: string): void {
    const isSentUnsaved = this.unsaved?.text === text;
    // Read again: another tab, or the same conversation opened again, may have saved another text.
    const stored = readDraft(this.options.storage, this.options.id);
    const isOlderVersion = isSentUnsaved && stored?.text === this.knownText;
    if (stored?.text === text || isOlderVersion) {
      clearDraft(this.options.storage, this.options.id);
    }
    if (isSentUnsaved) {
      this.forgetUnsaved();
    }
    if (isSentUnsaved || this.knownText === text) {
      this.knownText = "";
    }
  }

  /**
   * The draft once the core answered its message. The text sent leaves the storage, and what was taken
   * back meanwhile stays there, unless another tab has signed out since.
   */
  settle(sending: Draft, refusal: string | undefined, choice: DraftChoice): Draft {
    const isForgotten = this.unsaved === undefined && this.knownText === "";
    if (refusal === undefined) {
      this.holdsTakenBack = false;
      this.settleSent(sending.text);
    }
    const settled = settleDraft(sending, refusal);
    if (sending.takenBack !== "" && !isForgotten) {
      this.saveNow({ ...choice, text: settled.text });
    }
    return settled;
  }

  /**
   * Takes the text that another tab saved, sent or erased, unless the user has typed another one here since,
   * or a text was taken back here, which is nowhere else.
   */
  follow(event: Pick<StorageEvent, "key" | "newValue">): void {
    // A plain removal has no value: it made room or cleared the storage, and the text on the screen stays.
    const announced = parseDraft(event.newValue);
    if (announced !== undefined && event.key === draftKey(this.options.id)) {
      const hasTypedSince = this.unsaved !== undefined && this.unsaved.text !== this.knownText;
      const stored = readDraft(this.options.storage, this.options.id);
      // An event may come late, after a newer save of this tab.
      const isStillTrue = (stored?.text ?? "") === announced.text;
      const isNewText = announced.text !== this.knownText;
      const isFollowing = !hasTypedSince && !this.holdsTakenBack;
      if (isFollowing && isStillTrue && isNewText) {
        this.forgetUnsaved();
        this.knownText = announced.text;
        this.options.onFollow(announced.text);
      }
    }
  }

  /** Forgets what was typed here before a sign-out, in this tab or in another one. */
  forgetAfterSignOut(): void {
    this.forgetUnsaved();
    // This tab may have saved its text again in the instant before it learned of the sign-out.
    const stored = readDraft(this.options.storage, this.options.id);
    if (stored?.text === this.knownText) {
      clearDraft(this.options.storage, this.options.id);
    }
    this.knownText = "";
  }

  /** Whether the storage holds this content already; an empty text needs no save when there is none to remove. */
  private isAlreadySaved(content: DraftContent): boolean {
    let isSaved: boolean;
    const stored = readDraft(this.options.storage, this.options.id);
    if (content.text !== "") {
      isSaved = stored !== undefined && isSameContent(content, stored);
    } else {
      // Not followed while a text taken back was here: emptying that one must not remove the other tab's.
      const isOtherTabs = this.holdsTakenBack && stored?.text !== this.knownText;
      isSaved = this.knownText === "" || isOtherTabs;
    }
    return isSaved;
  }

  /** Cancels the save that waits, if any. */
  private forgetUnsaved(): void {
    clearTimeout(this.timer);
    this.unsaved = undefined;
  }
}

/** Whether both hold the same text and the same choices. */
function isSameContent(one: DraftContent, other: DraftContent): boolean {
  return one.text === other.text && isSameChoice(one, other);
}
