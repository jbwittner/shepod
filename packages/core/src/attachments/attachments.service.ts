import { createHash, randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";

import {
  type Attachment,
  ATTACHMENT_SIZE_MAX,
  DIGEST_ALGORITHM,
  HttpStatus,
  log,
  type TurnAttachment,
} from "@jbwittner/shepod-common";
import type { OnModuleDestroy } from "@nestjs/common";

import type { ConversationStore } from "../conversations/conversation-store.ts";
import { errorCode } from "../database/error-code.ts";
import { agentHeaders, type FileHeaders, pageHeaders } from "./attachment-headers.ts";
import { type AttachmentStore, shownAttachment, type StoredFile } from "./attachment-store.ts";
import { readFileType } from "./file-type.ts";
import { TransferLimit } from "./transfer-limit.ts";

/**
 * Most files received at once, and sent at once, by both ports: each is held whole in memory, several
 * times while the database gives or takes it.
 */
const UPLOADS_MAX = 2;
const DOWNLOADS_MAX = 2;

/** Longest time for a file to arrive, and to leave: a slow peer keeps the place of another one. */
const UPLOAD_TIMEOUT_MS = 120_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** How long a file waits for its message, and the delay between two deletions of those that waited too long. */
const UNSENT_KEPT_MS = 604_800_000;
const DELETION_INTERVAL_MS = 3_600_000;

/** The part of an HTTP answer that sends a file. */
export type FileResponse = Writable & { writeHead(status: number, headers: FileHeaders): unknown };

/** The file is larger than the contract allows; nothing was stored. */
export class AttachmentTooLargeError extends Error {
  /** An error that names no file. */
  constructor() {
    super("the file is too large");
    this.name = "AttachmentTooLargeError";
  }
}

/** The file did not arrive whole, or not in time; nothing was stored. */
export class UploadCutError extends Error {
  /** An error that names no file. */
  constructor() {
    super("the file did not arrive whole");
    this.name = "UploadCutError";
  }
}

/**
 * The files that users attach: received from the front end, and sent to it and to the agents, a few at
 * once. Those that no message names are deleted after a while.
 */
export class AttachmentsService implements OnModuleDestroy {
  readonly #store: AttachmentStore;
  readonly #uploads = new TransferLimit(UPLOADS_MAX);
  readonly #downloads = new TransferLimit(DOWNLOADS_MAX);
  /** What cuts each transfer in progress. */
  readonly #cuts = new Set<() => void>();
  #deletionTimer: NodeJS.Timeout | undefined;
  #isClosed = false;

  /** A service on this store, which deletes the forgotten files each time that of the conversations opens. */
  constructor(store: AttachmentStore, conversations: Pick<ConversationStore, "onOpen">) {
    this.#store = store;
    conversations.onOpen(() => {
      void this.deleteForgotten();
    });
  }

  /**
   * Keeps this file for a message to come. Throws AttachmentTooLargeError, at once when its size is
   * announced, or UploadCutError.
   */
  async upload(name: string, body: Readable, announcedSize = 0): Promise<Attachment> {
    if (announcedSize > ATTACHMENT_SIZE_MAX) {
      throw new AttachmentTooLargeError();
    }
    return this.#uploads.run(async () => {
      const content = await this.#readBody(body);
      const attachment: TurnAttachment = {
        id: randomUUID(),
        name,
        ...readFileType(content),
        size: content.length,
        digest: createHash(DIGEST_ALGORITHM).update(content).digest("hex"),
      };
      await this.#store.create(attachment, content);
      log("info", "file received", { id: attachment.id, size: attachment.size });
      return shownAttachment(attachment);
    });
  }

  /** Describes a file; undefined when there is none. */
  find(id: string): Promise<TurnAttachment | undefined> {
    return this.#store.find(id);
  }

  /** Sends a file to the front end; false, and nothing answered, when there is none. */
  send(id: string, response: FileResponse): Promise<boolean> {
    return this.#sendFile(() => this.#store.read(id), pageHeaders, response);
  }

  /** Sends a file of its conversations to an agent; false, and nothing answered, when there is none. */
  sendToAgent(id: string, agent: string, response: FileResponse): Promise<boolean> {
    return this.#sendFile(() => this.#store.readForAgent(id, agent), agentHeaders, response);
  }

  /** Removes a file that no message has; false when there is none. */
  remove(id: string): Promise<boolean> {
    return this.#store.deleteUnsent(id);
  }

  /** Deletes the files that waited too long for a message, now and every hour; never rejects. */
  async deleteForgotten(): Promise<void> {
    clearTimeout(this.#deletionTimer);
    if (!this.#isClosed) {
      this.#deletionTimer = setTimeout(() => {
        void this.deleteForgotten();
      }, DELETION_INTERVAL_MS);
      try {
        const count = await this.#store.deleteUnsentBefore(new Date(Date.now() - UNSENT_KEPT_MS));
        if (count > 0) {
          log("info", "files never sent deleted", { count });
        }
      } catch (error: unknown) {
        log("warn", "files never sent not deleted", { code: errorCode(error) });
      }
    }
  }

  /** Nest's first shutdown step: cuts the transfers, which would hold the ports open. */
  onModuleDestroy(): void {
    this.#isClosed = true;
    clearTimeout(this.#deletionTimer);
    for (const cut of this.#cuts) {
      cut();
    }
  }

  /** The whole body, read within its size and its time. */
  #readBody(body: Readable): Promise<Buffer> {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const chunks: Buffer[] = [];
    let size = 0;
    const cut = (): void => {
      reject(new UploadCutError());
    };
    const read = (chunk: Buffer): void => {
      size += chunk.length;
      if (size > ATTACHMENT_SIZE_MAX) {
        reject(new AttachmentTooLargeError());
      } else {
        chunks.push(chunk);
      }
    };
    if (body.destroyed) {
      // Its sender left while it waited: nothing more will be told of it.
      cut();
    } else {
      body.on("data", read);
      body.once("end", () => {
        resolve(Buffer.concat(chunks));
      });
      body.once("error", cut);
      body.once("close", cut);
    }
    return this.#withinTime(promise, cut, UPLOAD_TIMEOUT_MS).finally(() => {
      body.off("data", read);
      body.pause();
    });
  }

  /** Reads a file and writes it as an answer, once there is room for it; false when there is none. */
  #sendFile(
    read: () => Promise<StoredFile | undefined>,
    headersOf: (attachment: Attachment) => FileHeaders,
    response: FileResponse,
  ): Promise<boolean> {
    return this.#downloads.run(async () => {
      let isFound = true;
      // Otherwise its peer left while it waited.
      if (!response.destroyed) {
        const file = await read();
        isFound = file !== undefined;
        if (file !== undefined) {
          response.writeHead(HttpStatus.ok, headersOf(file.attachment));
          await this.#write(response, file.content);
        }
      }
      return isFound;
    });
  }

  /** Writes the content, and waits until its peer took it, left, or was cut. */
  #write(response: FileResponse, content: Buffer): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    if (response.destroyed) {
      // Its peer left during the read: nothing more will be told of it.
      resolve(undefined);
    } else {
      response.once("close", resolve);
      response.once("error", resolve);
      response.end(content);
    }
    const cut = (): void => {
      response.destroy();
    };
    return this.#withinTime(promise, cut, DOWNLOAD_TIMEOUT_MS);
  }

  /** Waits for this transfer, which this cuts when it takes too long or when the service closes. */
  async #withinTime<Result>(
    transfer: Promise<Result>,
    cut: () => void,
    timeoutMs: number,
  ): Promise<Result> {
    const timer = setTimeout(cut, timeoutMs);
    this.#cuts.add(cut);
    if (this.#isClosed) {
      cut();
    }
    let result: Result;
    try {
      result = await transfer;
    } finally {
      clearTimeout(timer);
      this.#cuts.delete(cut);
    }
    return result;
  }
}
