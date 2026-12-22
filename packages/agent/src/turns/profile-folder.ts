import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isProfileFilePath, log, type ProfileFile } from "@jbwittner/shepod-common";

/** Folder of the agent's home that holds the profile of each conversation, while its turn runs. */
const PROFILES_FOLDER = "profiles";

/** Name of the folder given to the SDK: Claude names the skills after it, as in "profile:java". */
const PROFILE_FOLDER = "profile";

/** Start of the name of a folder that is being removed. */
const REMOVED_PREFIX = "removed-";

/** Permissions of the files, whatever the umask of the process. */
const FILE_MODE = 0o644;
const EXECUTABLE_MODE = 0o755;

/**
 * Writes the files of a turn's profile and gives their folder. It has the same path for every turn
 * of a conversation, whose history may name it; what an earlier turn left is no longer there.
 */
export function writeProfileFolder(
  home: string,
  conversationId: string,
  files: readonly ProfileFile[],
): string {
  if (!files.every((file) => isProfileFilePath(file.path))) {
    throw new Error("a file of the profile is misplaced");
  }
  const old = setAside(home, conversationId);
  try {
    rmSync(old, { recursive: true, force: true });
  } catch {
    // A command may have left what cannot be deleted: it is no longer in the way.
  }
  const folder = join(home, PROFILES_FOLDER, conversationId, PROFILE_FOLDER);
  mkdirSync(folder, { recursive: true });
  for (const file of files) {
    const path = join(folder, file.path);
    const mode = file.isExecutable ? EXECUTABLE_MODE : FILE_MODE;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from(file.content, "base64"));
    chmodSync(path, mode);
  }
  return folder;
}

/** Removes the profile of this conversation, if there is one; throws when a part of it stays. */
export function removeProfileFolder(home: string, conversationId: string): void {
  rmSync(setAside(home, conversationId), { recursive: true, force: true });
}

/** Removes every profile, when the agent starts: it may have been killed during a turn. Never throws. */
export function clearProfileFolders(home: string): void {
  try {
    rmSync(join(home, PROFILES_FOLDER), { recursive: true, force: true });
  } catch (error: unknown) {
    let reason = "unknown";
    if (error instanceof Error) {
      reason = error.message;
    }
    log("warn", "old profiles were not removed", { reason });
  }
}

/** Renames the profile of this conversation, if there is one, so that its path is free; gives its new path. */
function setAside(home: string, conversationId: string): string {
  const folder = join(home, PROFILES_FOLDER, conversationId);
  const aside = join(home, PROFILES_FOLDER, `${REMOVED_PREFIX}${randomUUID()}`);
  if (existsSync(folder)) {
    renameSync(folder, aside);
  }
  return aside;
}
