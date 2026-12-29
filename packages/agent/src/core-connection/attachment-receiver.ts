import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import {
  attachmentDownloadPath,
  AUTHORIZATION_HEADER,
  BEARER_PREFIX,
  DIGEST_ALGORITHM,
  HttpStatus,
  log,
  type TurnAttachment,
  TURNS_RESUME_TIMEOUT_MS,
} from "@jbwittner/shepod-common";

import type { ReceivedAttachment } from "../turns/agent-driver.ts";
import { attachmentFolder, safeFileName } from "../turns/attachment-folder.ts";

/** Longest duration of one download, the wait for its turn in the core included. */
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** First delay before a download is tried again, then doubled up to the longest one. */
const MIN_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 30_000;
const RETRY_DELAY_FACTOR = 2;

/** Permissions of a file: for the agent only, and never executable. */
const FILE_MODE = 0o600;

/** Start of the name of a file that is being written. */
const TEMPORARY_PREFIX = ".receiving-";

/** What the protocols of a WebSocket become, to ask for a file on the same port. */
const HTTP_PROTOCOLS: Record<string, string> = { "ws:": "http:", "wss:": "https:" };

/** From this status on, the core or a proxy failed: the same request may work later. */
const FIRST_SERVER_ERROR = 500;

/** Why a file cannot be had, in words for the user, after its name. */
const NO_CORE_REASON = "the agent has no address or no token of the core";
const LATE_REASON = "the core did not give it in time";
const GONE_REASON = "the core no longer has it";
const REFUSED_REASON = "the core refused the token of the agent";
const NOT_SERVED_REASON = "the core, or a proxy before it, does not serve files on this port";
const WRONG_CONTENT_REASON = "what the core gave is not this file";
const LINK_REASON = "its folder is a link";

/** What the receiver needs: the agent's disk, and the way to the core. */
export type AttachmentReceiverOptions = {
  /** The agent's disk: the files are beside the folder of their conversation. */
  home: string;
  /** Address of the core's WebSocket; undefined when the variable is wrong. */
  coreUrl: string | undefined;
  /** Called before each download; undefined when the agent has no token. */
  readToken: () => string | undefined;
  /** For the tests: other time limits. */
  retryDelayMs?: number;
  downloadTimeoutMs?: number;
  /** For all the files of a message together. */
  giveUpAfterMs?: number;
};

/** A file that cannot be had, whatever the number of attempts; its message is the reason. */
class RefusedFileError extends Error {}

/** Puts the files of the messages on the agent's disk, from the core. */
export class AttachmentReceiver {
  readonly #options: AttachmentReceiverOptions;

  /** A receiver that asks the core for nothing until its first file. */
  constructor(options: AttachmentReceiverOptions) {
    this.#options = options;
  }

  /**
   * Gives where these files are, once each one is on the disk; what is there already is not downloaded.
   * Rejects with words for the user when one cannot be had, or when this signal is aborted.
   */
  async receive(
    conversationId: string,
    attachments: readonly TurnAttachment[],
    signal: AbortSignal,
  ): Promise<ReceivedAttachment[]> {
    const { giveUpAfterMs = TURNS_RESUME_TIMEOUT_MS } = this.#options;
    const deadline = performance.now() + giveUpAfterMs;
    const received: ReceivedAttachment[] = [];
    for (const attachment of attachments) {
      const { name, mediaType, size, width, height } = attachment;
      const safeName = safeFileName(name);
      let path: string;
      try {
        path = await this.#receiveOne(conversationId, attachment, deadline, signal);
      } catch (error: unknown) {
        signal.throwIfAborted();
        throw new Error(`The file ${safeName} could not be received: ${reasonOf(error)}.`, {
          cause: error,
        });
      }
      const file: ReceivedAttachment = { path, mediaType, size };
      if (width !== undefined && height !== undefined) {
        file.width = width;
        file.height = height;
      }
      received.push(file);
    }
    return received;
  }

  /** Gives the path of this file, downloaded unless the right one is there. */
  async #receiveOne(
    conversationId: string,
    attachment: TurnAttachment,
    deadline: number,
    signal: AbortSignal,
  ): Promise<string> {
    const root = attachmentFolder(this.#options.home, conversationId);
    const folder = join(root, attachment.id);
    const path = join(folder, safeFileName(attachment.name));
    makeFolder(root);
    makeFolder(folder);
    if (!isRightFile(path, attachment)) {
      const content = await this.#downloadWithRetries(attachment, deadline, signal);
      const temporary = join(root, `${TEMPORARY_PREFIX}${randomUUID()}`);
      try {
        // "wx": never through something that is there already.
        writeFileSync(temporary, content, { mode: FILE_MODE, flag: "wx" });
        renameSync(temporary, path);
      } finally {
        rmSync(temporary, { force: true });
      }
    }
    return path;
  }

  /** Downloads this file, again while the core is away, until this deadline of performance.now(). */
  async #downloadWithRetries(
    attachment: TurnAttachment,
    deadline: number,
    signal: AbortSignal,
  ): Promise<Buffer> {
    const { retryDelayMs = MIN_RETRY_DELAY_MS } = this.#options;
    let delay = retryDelayMs;
    let content: Buffer | undefined;
    while (content === undefined) {
      try {
        content = await this.#download(attachment, signal);
      } catch (error: unknown) {
        signal.throwIfAborted();
        if (error instanceof RefusedFileError) {
          throw error;
        }
        if (performance.now() + delay > deadline) {
          throw new RefusedFileError(LATE_REASON, { cause: error });
        }
        if (delay === retryDelayMs) {
          // Once, and without the name of the file, which is the user's.
          log("warn", "a file is not received yet, tried again", { attachment: attachment.id });
        }
        await pause(delay, undefined, { signal });
        delay = Math.min(delay * RETRY_DELAY_FACTOR, MAX_RETRY_DELAY_MS);
      }
    }
    return content;
  }

  /** Downloads this file once; rejects with a RefusedFileError when another attempt would not help. */
  async #download(attachment: TurnAttachment, signal: AbortSignal): Promise<Buffer> {
    const { coreUrl, readToken, downloadTimeoutMs = DOWNLOAD_TIMEOUT_MS } = this.#options;
    const token = readToken();
    if (coreUrl === undefined || token === undefined) {
      throw new RefusedFileError(NO_CORE_REASON);
    }
    const response = await fetch(downloadUrl(coreUrl, attachment.id), {
      headers: { [AUTHORIZATION_HEADER]: `${BEARER_PREFIX}${token}` },
      // The token would go with it.
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(downloadTimeoutMs)]),
    });
    if (response.status !== HttpStatus.ok) {
      await response.body?.cancel();
      throw refusalOf(response.status);
    }
    const content = await readAtMost(response, attachment.size);
    if (content === undefined || digestOf(content) !== attachment.digest) {
      throw new RefusedFileError(WRONG_CONTENT_REASON);
    }
    return content;
  }
}

/** Where to download this file: the port of this WebSocket, behind the same folder if it has one. */
function downloadUrl(coreUrl: string, id: string): string {
  const url = new URL(coreUrl);
  const protocol = HTTP_PROTOCOLS[url.protocol] ?? url.protocol;
  const folder = url.pathname.replace(/\/$/, "");
  return `${protocol}//${url.host}${folder}${attachmentDownloadPath(id)}`;
}

/** What to throw for this status: a refusal, or an ordinary error for one that may not last. */
function refusalOf(status: number): Error {
  let error: Error;
  if (status >= FIRST_SERVER_ERROR || status === HttpStatus.tooManyRequests) {
    error = new Error(`HTTP ${status}`);
  } else if (status === HttpStatus.notFound) {
    error = new RefusedFileError(GONE_REASON);
  } else if (status === HttpStatus.unauthorized) {
    error = new RefusedFileError(REFUSED_REASON);
  } else if (status === HttpStatus.upgradeRequired) {
    error = new RefusedFileError(NOT_SERVED_REASON);
  } else {
    error = new RefusedFileError(`the core answered HTTP ${status}`);
  }
  return error;
}

/** The body of this answer; undefined as soon as it is longer than this. */
async function readAtMost(response: Response, size: number): Promise<Buffer | undefined> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const body: AsyncIterable<Uint8Array> | Uint8Array[] = response.body ?? [];
  // Leaving the loop cancels the rest of the body.
  for await (const chunk of body) {
    length += chunk.length;
    if (length > size) {
      break;
    }
    chunks.push(chunk);
  }
  let content: Buffer | undefined;
  if (length <= size) {
    content = Buffer.concat(chunks);
  }
  return content;
}

/** Makes this folder when it is missing; refuses a link, which would have the file written elsewhere. */
function makeFolder(path: string): void {
  mkdirSync(path, { recursive: true });
  if (!lstatSync(path).isDirectory()) {
    throw new RefusedFileError(LINK_REASON);
  }
}

/** Whether this path is the file itself, not a link to it nor a changed one. */
function isRightFile(path: string, { size, digest }: TurnAttachment): boolean {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  const mayBeRight = stats?.isFile() === true && stats.size === size;
  return mayBeRight && digestOf(readFileSync(path)) === digest;
}

/** The digest of this content, as the core writes it. */
function digestOf(content: Buffer): string {
  return createHash(DIGEST_ALGORITHM).update(content).digest("hex");
}

/** Why a file cannot be had; of an error of the disk, its code only, since its message has a path. */
function reasonOf(error: unknown): string {
  let reason = "an unexpected error";
  if (error instanceof RefusedFileError) {
    reason = error.message;
  } else if (error instanceof Error && "code" in error) {
    reason = `the disk of the agent refused it (${String(error.code)})`;
  }
  return reason;
}
