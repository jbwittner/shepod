import { chmod, lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/** The rights that let the agent remove what a folder holds. */
const OPEN_FOLDER_MODE = 0o700;

/** Removes a folder with all that it holds, never what a link names; rejects when something stays. */
export async function removeFolder(folder: string): Promise<void> {
  try {
    await rm(folder, { recursive: true, force: true });
  } catch {
    // Some tools forbid the writing of what they keep, as Go does with its modules.
    await openFolders(folder);
    await rm(folder, { recursive: true, force: true });
  }
}

/** Gives the agent the rights to change this folder and those inside, without following any link. */
async function openFolders(folder: string): Promise<void> {
  try {
    if ((await lstat(folder)).isDirectory()) {
      await chmod(folder, OPEN_FOLDER_MODE);
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          await openFolders(join(folder, entry.name));
        }
      }
    }
  } catch {
    // The removal that follows says what cannot be removed.
  }
}
