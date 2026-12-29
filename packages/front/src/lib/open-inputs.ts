import { type DraftMessage, joinMessages } from "./draft-message.ts";
import { type DraftStorage, putBackInStore } from "./draft-store.ts";

/** Puts a message back in the input of a conversation, which keeps it; says whether a stop gave it. */
export type TakeBack = (message: DraftMessage, isFromStop: boolean) => void;

/** The message inputs on screen, which take back a message that is edited. */
export class OpenInputs {
  /** By the id of the draft that each input shows. */
  private readonly inputs = new Map<string, TakeBack>();
  /** The messages that the browser refused to store, by the id of their draft. */
  private readonly unstored = new Map<string, DraftMessage>();

  /**
   * Adds the input of this draft, which gets the messages that the browser refused meanwhile; gives the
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
   * Gives this message to the input that shows this draft now, or puts it in the stored draft when the
   * conversation was left. An input opened again in this tab would not see a change of the storage.
   */
  giveBack(storage: DraftStorage, id: string, message: DraftMessage, isFromStop: boolean): void {
    const takeBack = this.inputs.get(id);
    if (takeBack !== undefined) {
      takeBack(message, isFromStop);
    } else {
      const isStored = putBackInStore(storage, id, message, Date.now());
      if (!isStored) {
        this.unstored.set(id, joinMessages(message, this.unstored.get(id) ?? { text: "" }));
      }
    }
  }

  /** Forgets the messages that the browser refused, on a sign-out; the inputs on screen stay. */
  clear(): void {
    this.unstored.clear();
  }
}

/** The inputs of this page: one object, since an answer may come after its conversation was left. */
export const openInputs = new OpenInputs();
