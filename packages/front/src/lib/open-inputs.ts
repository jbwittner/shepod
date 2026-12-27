import { type DraftStorage, joinTexts, putBackInStore } from "./draft-store.ts";

/** Puts a text back in the input of a conversation, which keeps it; says whether a stop gave it. */
export type TakeBack = (text: string, isFromStop: boolean) => void;

/** The message inputs on screen, which take back the text of a message that is edited. */
export class OpenInputs {
  /** By the id of the draft that each input shows. */
  private readonly inputs = new Map<string, TakeBack>();
  /** The texts that the browser refused to store, by the id of their draft. */
  private readonly unstored = new Map<string, string>();

  /**
   * Adds the input of this draft, which gets the texts that the browser refused meanwhile; gives the
   * function to call when it leaves the screen.
   */
  open(id: string, takeBack: TakeBack): () => void {
    this.inputs.set(id, takeBack);
    const unstored = this.unstored.get(id);
    if (unstored !== undefined) {
      this.unstored.delete(id);
      takeBack(unstored, false);
    }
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
  giveBack(storage: DraftStorage, id: string, text: string, isFromStop: boolean): void {
    const takeBack = this.inputs.get(id);
    if (takeBack !== undefined) {
      takeBack(text, isFromStop);
    } else {
      const isStored = putBackInStore(storage, id, text, Date.now());
      if (!isStored) {
        this.unstored.set(id, joinTexts(text, this.unstored.get(id) ?? ""));
      }
    }
  }

  /** Forgets the texts that the browser refused, on a sign-out; the inputs on screen stay. */
  clear(): void {
    this.unstored.clear();
  }
}

/** The inputs of this page: one object, since an answer may come after its conversation was left. */
export const openInputs = new OpenInputs();
