import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isProfileFilePath, type ProfileFile } from "@jbwittner/shepod-common";

/** Folder of the agent's home that holds the profile of each conversation, while its turn runs. */
const PROFILES_FOLDER = "profiles";

/** Name of the folder given to the SDK: Claude names the skills after it, as in "profile:java". */
const PROFILE_FOLDER = "profile";

/** Permissions of the files, whatever the umask of the process. */
const FILE_MODE = 0o644;
const EXECUTABLE_MODE = 0o755;

/**
 * Writes the files of a turn's profile and gives their folder. It has the same path for every turn
 * of a conversation, whose history may name it; what an earlier turn left there is removed.
 */
export function writeProfileFolder(
  home: string,
  conversationId: string,
  files: readonly ProfileFile[],
): string {
  if (!files.every((file) => isProfileFilePath(file.path))) {
    throw new Error("a file of the profile is misplaced");
  }
  removeProfileFolder(home, conversationId);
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

/** Removes the profile of this conversation, if there is one. */
export function removeProfileFolder(home: string, conversationId: string): void {
  rmSync(join(home, PROFILES_FOLDER, conversationId), { recursive: true, force: true });
}
