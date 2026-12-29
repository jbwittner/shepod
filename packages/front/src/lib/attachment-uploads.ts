import { type Attachment, ATTACHMENT_SIZE_MAX, formatSize } from "@jbwittner/shepod-common";

import {
  attachmentsProblem,
  type NamedFile,
  removeAttachment,
  uploadAttachment,
} from "./attachments.ts";
import type { Fetcher } from "./session.ts";

/** Where a file is on its way to the core. */
export const UploadState = { waiting: "waiting", sending: "sending", refused: "refused" } as const;

/** One of the values of UploadState. */
export type UploadStateValue = (typeof UploadState)[keyof typeof UploadState];

/** A file that the core does not have yet, or refused. */
export type Upload = {
  /** Names it in this page, as long as the core gave it no id. */
  key: number;
  name: string;
  size: number;
  state: UploadStateValue;
  /** Why it is refused, in words for the user. */
  problem?: string;
};

/** What the uploads of a message need. */
export type AttachmentUploadsOptions = {
  fetcher: Fetcher;
  /** Called with a file that the core took while no input showed the message. */
  onUnseen: (attachment: Attachment) => void;
};

/** The input that shows the message, and whom the uploads tell what to show. */
export type UploadsView = {
  /** The files that the message has already, which count in its limits. */
  attached: () => readonly Attachment[];
  onChange: (uploads: Upload[]) => void;
  /** Called with a file once the core has it: it is no longer among the uploads. */
  onUploaded: (attachment: Attachment) => void;
};

/** An upload with its bytes, and what cuts it. */
type Entry = { upload: Upload; named: NamedFile; canceller: AbortController };

/** Whether one of these files is still on its way: the message waits for it. */
export function isUploading(uploads: Upload[]): boolean {
  return uploads.some((upload) => upload.state !== UploadState.refused);
}

/**
 * Sends the files of a message to the core as soon as they are attached, one after the other. Goes on
 * without an input: the user may look at another conversation meanwhile.
 */
export class AttachmentUploads {
  private readonly options: AttachmentUploadsOptions;
  /** Undefined while no input shows the message. */
  private view: UploadsView | undefined;
  private entries: Entry[] = [];
  private lastKey = 0;
  private isSending = false;

  /** No file yet. */
  constructor(options: AttachmentUploadsOptions) {
    this.options = options;
  }

  /** Shows the files to this input, at once and at each change, until the returned function is called. */
  open(view: UploadsView): () => void {
    this.view = view;
    this.show();
    return () => {
      // Another input may show the message since.
      if (this.view === view) {
        this.view = undefined;
      }
    };
  }

  /** Whether a file is still on its way. */
  get isRunning(): boolean {
    return isUploading(this.entries.map((entry) => entry.upload));
  }

  /** Sends these files after those that wait; one beyond the limits is refused without being sent. */
  add(files: NamedFile[]): void {
    for (const named of files) {
      this.lastKey += 1;
      const { name, file } = named;
      const upload: Upload = {
        key: this.lastKey,
        name,
        size: file.size,
        state: UploadState.waiting,
      };
      const problem = this.problemOf(file.size);
      if (problem !== undefined) {
        upload.state = UploadState.refused;
        upload.problem = problem;
      }
      this.entries.push({ upload, named, canceller: new AbortController() });
    }
    this.show();
    void this.sendWaiting();
  }

  /** Takes this file away, and cuts its upload. */
  remove(key: number): void {
    const removed = this.entries.find((entry) => entry.upload.key === key);
    this.entries = this.entries.filter((entry) => entry !== removed);
    removed?.canceller.abort();
    this.show();
  }

  /** Takes the refused files away, once the message has left without them. */
  forgetRefused(): void {
    this.entries = this.entries.filter((entry) => entry.upload.state !== UploadState.refused);
    this.show();
  }

  /** Cuts every upload and forgets the refused files, on a sign-out. */
  close(): void {
    const closed = this.entries;
    this.entries = [];
    for (const entry of closed) {
      entry.canceller.abort();
    }
    this.show();
  }

  /** Why one more file of this size cannot be in the message; undefined when it can. */
  private problemOf(size: number): string | undefined {
    const coming = this.entries
      .map((entry) => entry.upload)
      .filter((upload) => upload.state !== UploadState.refused);
    let problem = attachmentsProblem([...(this.view?.attached() ?? []), ...coming, { size }]);
    if (size > ATTACHMENT_SIZE_MAX) {
      problem = `${formatSize(ATTACHMENT_SIZE_MAX)} at most.`;
    }
    return problem;
  }

  /** Sends the files that wait, those added meanwhile included; does nothing when this goes on already. */
  private async sendWaiting(): Promise<void> {
    if (!this.isSending) {
      this.isSending = true;
      let next = this.nextWaiting();
      while (next !== undefined) {
        await this.send(next);
        next = this.nextWaiting();
      }
      this.isSending = false;
    }
  }

  /** The first file that waits. */
  private nextWaiting(): Entry | undefined {
    return this.entries.find((entry) => entry.upload.state === UploadState.waiting);
  }

  /** Sends this file, and gives it to the message or says why it is refused. */
  private async send(entry: Entry): Promise<void> {
    const { fetcher, onUnseen } = this.options;
    entry.upload = { ...entry.upload, state: UploadState.sending };
    this.show();
    const result = await uploadAttachment(entry.named, entry.canceller.signal, fetcher);
    const isWanted = this.entries.includes(entry);
    if (result.ok && isWanted) {
      this.entries = this.entries.filter((one) => one !== entry);
      if (this.view === undefined) {
        onUnseen(result.value);
      } else {
        this.view.onUploaded(result.value);
      }
      this.show();
    } else if (result.ok) {
      // Removed too late to cut its upload.
      await removeAttachment(result.value.id, fetcher);
    } else if (isWanted) {
      entry.upload = { ...entry.upload, state: UploadState.refused, problem: result.message };
      this.show();
    }
  }

  /** Shows the files as they are now. */
  private show(): void {
    this.view?.onChange(this.entries.map((entry) => entry.upload));
  }
}
