import { accessSync, constants, lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { log } from "@jbwittner/shepod-common";

import { ensureShepodFolder } from "../profile/profile-folder.ts";

/** The SQLite file of Shepod's folder that carries the lock. It is never deleted nor opened otherwise. */
const LOCK_FILE = "agent.lock";

/** No wait for another holder: the caller chooses when to try again. */
const NO_WAIT_MS = 0;

/** Takes SQLite's exclusive lock on the file, which the open transaction then keeps. */
const TAKE_LOCK_SQL = "PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE";

/** SQLite's result code when another connection holds the lock: the one refusal that is expected. */
const SQLITE_BUSY = 5;

/** The bits of an extended result code of SQLite that hold its primary code. */
const PRIMARY_RESULT_CODE = 0xff;

/** The lock of an agent's disk, which one holder at a time has; the system frees it when its process dies. */
export class DiskLock {
  readonly #home: string;

  /** The open lock file, only while this object holds the lock. */
  #database: DatabaseSync | undefined;

  /** Why the disk refused the last try, already logged; undefined when it did not. */
  #failureReason: string | undefined;

  /** The lock of the disk that holds this home folder; it is not taken yet. */
  constructor(home: string) {
    this.#home = home;
  }

  /** Tells whether the disk itself refused the last try, rather than another holder. */
  get hasFailed(): boolean {
    return this.#failureReason !== undefined;
  }

  /** Takes the lock without waiting; false when another has it, or when the disk fails, which is logged. */
  tryLock(): boolean {
    if (this.#database === undefined) {
      let database: DatabaseSync | undefined;
      try {
        // Never through a link: the profile would replace it by a folder without the lock.
        const path = join(ensureShepodFolder(this.#home), LOCK_FILE);
        refuseLink(path);
        database = new DatabaseSync(path, { timeout: NO_WAIT_MS });
        // SQLite opens a read-only file anyway, then gives this "lock" to everyone who asks.
        accessSync(path, constants.W_OK);
        database.exec(TAKE_LOCK_SQL);
        this.#database = database;
        this.#failureReason = undefined;
      } catch (error: unknown) {
        // Closed, since the caller tries again and again.
        database?.close();
        const reason = String(error);
        const isHeldElsewhere =
          error instanceof Error &&
          "errcode" in error &&
          typeof error.errcode === "number" &&
          (error.errcode & PRIMARY_RESULT_CODE) === SQLITE_BUSY;
        if (isHeldElsewhere) {
          this.#failureReason = undefined;
        } else if (reason !== this.#failureReason) {
          // Once: the retries do not repeat it.
          log("warn", "the disk was not locked", { reason });
          this.#failureReason = reason;
        }
      }
    }
    return this.#database !== undefined;
  }

  /** Frees the lock; does nothing when this object does not hold it. */
  release(): void {
    this.#database?.close();
    this.#database = undefined;
  }
}

/**
 * Throws when something else than a file has the name of the lock, such as a link to another disk.
 * Never opens it: closing any descriptor of the file would free the lock that SQLite holds on it.
 */
function refuseLink(path: string): void {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  const isOther = stats !== undefined && !stats.isFile();
  if (isOther) {
    throw new Error(`${LOCK_FILE} is not a file`);
  }
}
