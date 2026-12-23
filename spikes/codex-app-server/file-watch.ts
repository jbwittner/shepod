import { type Stats, statSync, watch } from "node:fs";
import { basename, dirname } from "node:path";

/** What became of a file, seen from outside: its content is never read. */
export type FileHistory = {
  looks: number;
  /** The looks that gave an error, other than the absence of the file. */
  failedLooks: number;
  /** The longest time between two looks: what is shorter may have been missed. */
  longestGapMs: number;
  wasAbsent: boolean;
  wasEmpty: boolean;
  modes: string[];
  writing: "none" | "replaced" | "in place";
  /** How many events about this file came from its folder, as a program that follows it gets them. */
  folderEvents: number;
  /** Whether the watch of the folder failed: its events are then no longer counted. */
  hasFolderFailed: boolean;
};

/** A file that is watched: `read` gives what was seen so far, and `stop` ends it. */
export type FileWatch = { read(): FileHistory; stop(): void };

/** Between two looks. */
const LOOK_DELAY_MS = 1;

/** The bits of a file's mode that say who may use it. */
const MODE_BITS = 0o777;

/**
 * Looks at a file again and again, by its status only, and listens to the events of its folder.
 * Throws when the folder cannot be watched; what fails later is only counted.
 */
export function watchFile(path: string): FileWatch {
  const modes = new Set<string>();
  const history = {
    looks: 0,
    longestGapMs: 0,
    wasAbsent: false,
    wasEmpty: false,
    folderEvents: 0,
    failedLooks: 0,
    hasFolderFailed: false,
  };
  let writing: FileHistory["writing"] = "none";
  let known: { inode: number; writtenAt: number } | undefined;
  let lastLookAt = performance.now();

  /** Adds what the file is now to its history. */
  function look(): void {
    const now = performance.now();
    history.looks += 1;
    history.longestGapMs = Math.max(history.longestGapMs, Math.ceil(now - lastLookAt));
    lastLookAt = now;
    let status: Stats | undefined;
    let hasFailed = false;
    try {
      status = statSync(path, { throwIfNoEntry: false });
    } catch {
      // Thrown from the timer, it would end this process, and Codex with it.
      hasFailed = true;
      history.failedLooks += 1;
    }
    if (status === undefined) {
      history.wasAbsent = history.wasAbsent || !hasFailed;
    } else {
      history.wasEmpty = history.wasEmpty || status.size === 0;
      modes.add(`0${(status.mode & MODE_BITS).toString(8)}`);
      if (known !== undefined && known.inode !== status.ino) {
        writing = "replaced";
      } else if (known !== undefined && known.writtenAt !== status.mtimeMs) {
        writing = "in place";
      }
      known = { inode: status.ino, writtenAt: status.mtimeMs };
    }
  }

  // The folder rather than the file: a watched file that is replaced gives no event any more. It
  // comes before the timer, which would be left behind if this threw.
  const folderWatch = watch(dirname(path), (_event, name) => {
    if (name === basename(path)) {
      history.folderEvents += 1;
    }
  });
  folderWatch.on("error", () => {
    history.hasFolderFailed = true;
  });
  look();
  const timer = setInterval(look, LOOK_DELAY_MS);
  return {
    read: () => ({ ...history, modes: [...modes], writing }),
    stop: () => {
      clearInterval(timer);
      folderWatch.close();
    },
  };
}
