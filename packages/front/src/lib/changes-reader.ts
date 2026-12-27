import type { Changes } from "@jbwittner/shepod-common";

import { readChanges } from "./changes.ts";
import type { Fetcher } from "./session.ts";

/** What the page shows of the changes of a conversation. */
export type ChangesView = {
  isReading: boolean;
  /** Undefined until they are read, and when the last read failed. */
  changes: Changes | undefined;
  /** Why the last read failed, in words for the user. */
  problem: string | undefined;
  /** When these changes were read. */
  readAt: Date | undefined;
};

/** The view before the first read. */
export const UNREAD_CHANGES: ChangesView = {
  isReading: false,
  changes: undefined,
  problem: undefined,
  readAt: undefined,
};

/** What a reader needs, and whom it tells what to show. */
export type ChangesReaderOptions = {
  conversationId: string;
  fetcher: Fetcher;
  onChange: (view: ChangesView) => void;
};

/** Reads what changed in the folder of a conversation, when the user asks for it. */
export class ChangesReader {
  private readonly options: ChangesReaderOptions;
  private view: ChangesView = UNREAD_CHANGES;

  /** A reader that has read nothing yet. */
  constructor(options: ChangesReaderOptions) {
    this.options = options;
  }

  /** Reads the changes, unless a read is in progress; a failure removes the former ones. Never throws. */
  async refresh(): Promise<void> {
    if (!this.view.isReading) {
      this.show({ ...this.view, isReading: true });
      const { conversationId, fetcher } = this.options;
      const result = await readChanges(conversationId, fetcher);
      if (result.ok) {
        this.show({ ...UNREAD_CHANGES, changes: result.value, readAt: new Date() });
      } else {
        this.show({ ...UNREAD_CHANGES, problem: result.message });
      }
    }
  }

  /** Shows this view from now on. */
  private show(view: ChangesView): void {
    this.view = view;
    this.options.onChange(view);
  }
}
