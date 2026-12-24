import { accessSync, constants, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { SHEPOD_FOLDER } from "../profile/profile-folder.ts";

/** The SQLite file of Shepod's folder that carries the lock. It is never deleted nor opened otherwise. */
const LOCK_FILE = "agent.lock";

/** No wait for another holder: the caller chooses when to try again. */
const NO_WAIT_MS = 0;

/** Takes SQLite's exclusive lock on the file, which the open transaction then keeps. */
const TAKE_LOCK_SQL = "PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE";

/** The lock of an agent's disk, which one holder at a time has; the system frees it when its process dies. */
export class DiskLock {
  readonly #folder: string;

  /** The open lock file, only while this object holds the lock. */
  #database: DatabaseSync | undefined;

  constructor(home: string) {
    this.#folder = join(home, SHEPOD_FOLDER);
  }

  /** Takes the lock without waiting; false when another has it or the disk cannot be written. */
  tryLock(): boolean {
    if (this.#database === undefined) {
      let database: DatabaseSync | undefined;
      try {
        mkdirSync(this.#folder, { recursive: true });
        const path = join(this.#folder, LOCK_FILE);
        database = new DatabaseSync(path, { timeout: NO_WAIT_MS });
        // SQLite opens a read-only file anyway, then gives this "lock" to everyone who asks.
        accessSync(path, constants.W_OK);
        database.exec(TAKE_LOCK_SQL);
        this.#database = database;
      } catch {
        // Closed, since the caller tries again and again.
        database?.close();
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
