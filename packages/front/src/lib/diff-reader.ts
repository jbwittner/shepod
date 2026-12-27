import type { ChangedFileName, FileDiff } from "@jbwittner/shepod-common";

import { readFileDiff } from "./changes.ts";
import type { Fetcher } from "./session.ts";

/** What the page shows of the diff of a file; open without a diff nor a problem, it is being read. */
export type DiffView = {
  isOpen: boolean;
  diff: FileDiff | undefined;
  /** Why the diff cannot be shown, in words for the user. */
  problem: string | undefined;
};

/** A file as the page first shows it. */
export const CLOSED_DIFF: DiffView = { isOpen: false, diff: undefined, problem: undefined };

/** What a reader needs, and whom it tells what to show. */
export type DiffReaderOptions = {
  conversationId: string;
  file: ChangedFileName;
  fetcher: Fetcher;
  onChange: (view: DiffView) => void;
};

/** Reads the diff of a file when the user opens it, whatever the order of the answers. */
export class DiffReader {
  private readonly options: DiffReaderOptions;
  private view: DiffView = CLOSED_DIFF;
  /** Number of the last read asked for: only its answer is shown. */
  private askedRead = 0;

  /** A reader of a closed file. */
  constructor(options: DiffReaderOptions) {
    this.options = options;
  }

  /** Opens the file and reads its diff, or closes it. Never throws. */
  async toggle(): Promise<void> {
    if (this.view.isOpen) {
      // Its diff may still be on its way.
      this.askedRead += 1;
      this.show(CLOSED_DIFF);
    } else {
      this.show({ ...CLOSED_DIFF, isOpen: true });
      await this.refresh();
    }
  }

  /** Reads the diff of an open file again; the former one stays until then. Never throws. */
  async refresh(): Promise<void> {
    if (this.view.isOpen) {
      this.askedRead += 1;
      const number = this.askedRead;
      const { conversationId, file, fetcher } = this.options;
      const result = await readFileDiff(conversationId, file, fetcher);
      const isExpected = number === this.askedRead;
      if (isExpected && result.ok) {
        this.show({ isOpen: true, diff: result.value, problem: undefined });
      } else if (isExpected && !result.ok) {
        this.show({ isOpen: true, diff: undefined, problem: result.message });
      }
    }
  }

  /** Shows this view from now on. */
  private show(view: DiffView): void {
    this.view = view;
    this.options.onChange(view);
  }
}
