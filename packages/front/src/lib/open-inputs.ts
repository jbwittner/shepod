import { type DraftStorage, putBackInStore } from "./draft-store.ts";

/** Puts a text back in the input of a conversation, which keeps it. */
export type TakeBack = (text: string) => void;

/** The message inputs on screen, which take back the text of a message that is edited. */
export class OpenInputs {
  /** By the id of the draft that each input shows. */
  private readonly inputs = new Map<string, TakeBack>();
  private isSignedOut = false;

  /** Adds the input of this draft; gives the function to call when it leaves the screen. */
  open(id: string, takeBack: TakeBack): () => void {
    this.inputs.set(id, takeBack);
    this.isSignedOut = false;
    return () => {
      if (this.inputs.get(id) === takeBack) {
        this.inputs.delete(id);
      }
    };
  }

  /**
   * Gives this text to the input that shows this draft now, or puts it in the stored draft when the
   * conversation was left. An input opened again in this tab would not see a change of the storage.
   */
  giveBack(storage: DraftStorage, id: string, text: string): void {
    const takeBack = this.inputs.get(id);
    if (takeBack !== undefined) {
      takeBack(text);
    } else if (!this.isSignedOut) {
      putBackInStore(storage, id, text, Date.now());
    }
  }

  /** Stores no text that comes back late, since signing out leaves no draft, until an input opens again. */
  signOut(): void {
    this.isSignedOut = true;
  }
}

/** The inputs of this page: one object, since an answer may come after its conversation was left. */
export const openInputs = new OpenInputs();
