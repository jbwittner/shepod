import type { CommandDetails } from "@jbwittner/shepod-common";

import { readCommandDetails } from "./conversations.ts";
import type { Fetcher } from "./session.ts";

/** What the page shows of a command. */
export type CommandView = {
  isOpen: boolean;
  /** Whether a read was asked for and gave nothing yet: what is shown may be missing the output. */
  isOutdated: boolean;
  /** Whether the last read failed. */
  isUnread: boolean;
  /** Undefined until the core gave them, and once the command is closed. */
  details: CommandDetails | undefined;
};

/** A command as the page first shows it. */
export const CLOSED_COMMAND: CommandView = {
  isOpen: false,
  isOutdated: false,
  isUnread: false,
  details: undefined,
};

/** What a reader needs, and whom it tells what to show. */
export type CommandReaderOptions = {
  conversationId: string;
  /** The number of the event that starts the command. */
  number: number;
  fetcher: Fetcher;
  onChange: (view: CommandView) => void;
};

/** Reads the details of a command when the user opens it, whatever the order of the answers. */
export class CommandReader {
  private readonly options: CommandReaderOptions;
  private view: CommandView = CLOSED_COMMAND;
  /** Number of the last read asked for: only its answer is shown. */
  private askedRead = 0;

  /** A reader of a closed command. */
  constructor(options: CommandReaderOptions) {
    this.options = options;
  }

  /** Opens the command and reads its details, or closes it. Never throws. */
  async toggle(): Promise<void> {
    if (this.view.isOpen) {
      // Its details may still be on their way.
      this.askedRead += 1;
      this.change(CLOSED_COMMAND);
    } else {
      this.change({ isOpen: true });
      await this.refresh();
    }
  }

  /** Reads an open command again, for the output that came when it ended. Never throws. */
  async refresh(): Promise<void> {
    if (this.view.isOpen) {
      this.askedRead += 1;
      const number = this.askedRead;
      this.change({ isOutdated: true, isUnread: false });
      const { conversationId, number: eventNumber, fetcher } = this.options;
      const details = await readCommandDetails(conversationId, eventNumber, fetcher);
      const isExpected = number === this.askedRead;
      if (isExpected && details === undefined) {
        this.change({ isUnread: true });
      } else if (isExpected) {
        this.change({ isOutdated: false, details });
      }
    }
  }

  /** Changes these parts of what is shown. */
  private change(parts: Partial<CommandView>): void {
    this.view = { ...this.view, ...parts };
    this.options.onChange(this.view);
  }
}
