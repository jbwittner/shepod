import type { Attachment } from "@jbwittner/shepod-common";

import { AttachmentUploads } from "./attachment-uploads.ts";
import { openStorage } from "./browser-storage.ts";
import { openInputs } from "./open-inputs.ts";
import type { Fetcher } from "./session.ts";

/** The files on their way to the core, for every draft of this tab: they outlive the input that sends them. */
export class DraftUploads {
  private readonly fetcher: Fetcher;
  private readonly onUnseen: (id: string, attachment: Attachment) => void;
  /** By the id of their draft. */
  private readonly uploads = new Map<string, AttachmentUploads>();

  /** Uploads that give to onUnseen the files that arrive while no input shows their draft. */
  constructor(fetcher: Fetcher, onUnseen: (id: string, attachment: Attachment) => void) {
    this.fetcher = fetcher;
    this.onUnseen = onUnseen;
  }

  /** The uploads of this draft, the same ones each time that its input opens. */
  of(id: string): AttachmentUploads {
    const uploads =
      this.uploads.get(id) ??
      new AttachmentUploads({
        fetcher: this.fetcher,
        onUnseen: (attachment) => {
          this.onUnseen(id, attachment);
        },
      });
    this.uploads.set(id, uploads);
    return uploads;
  }

  /** Whether a file is on its way: closing or reloading the page would lose it. */
  areRunning(): boolean {
    return [...this.uploads.values()].some((uploads) => uploads.isRunning);
  }

  /** Cuts them all, on a sign-out: none must come back in a draft. */
  clear(): void {
    for (const uploads of this.uploads.values()) {
      uploads.close();
    }
  }
}

/** The uploads of this page: one object, since a file may arrive after its conversation was left. */
export const draftUploads = new DraftUploads(
  (path, init) => fetch(path, init),
  (id, attachment) => {
    const storage = openStorage(() => localStorage);
    openInputs.giveBack(storage, id, { text: "", attachments: [attachment] }, false);
  },
);
