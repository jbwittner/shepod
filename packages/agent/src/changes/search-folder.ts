import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

/** What a repository keeps in its folder: a folder, or a file in a linked worktree and in a submodule. */
const GIT_ENTRY = ".git";

/** Folders that are never searched: they hold the code of others, in very many folders. */
const SKIPPED_FOLDERS: readonly string[] = ["node_modules"];

/** The system's code when a folder does not exist. */
const NO_FOLDER_CODE = "ENOENT";

/** How deep the repositories are searched. */
const MAX_DEPTH = 5;

/** Most folders that are read for one search. */
const MAX_FOLDERS = 20_000;

/** What a folder holds, each path being relative to it. */
export type FolderSearch = {
  /** The least deep first; "" for the folder itself. */
  repositories: string[];
  /** The files outside of any repository. */
  looseFiles: string[];
  /** Whether there were too many folders to read them all. */
  isCut: boolean;
  /** Whether a folder that exists could not be read. */
  hasUnreadFolder: boolean;
};

/** A folder to read, and whether a repository holds it. */
type FolderToRead = { path: string; depth: number; isInRepository: boolean };

/** Finds the Git repositories of this folder, nested ones too, and its other files; follows no link. */
export async function searchFolder(
  folder: string,
  maxFolders: number = MAX_FOLDERS,
): Promise<FolderSearch> {
  const repositories: string[] = [];
  const looseFiles: string[] = [];
  const toRead: FolderToRead[] = [{ path: "", depth: 0, isInRepository: false }];
  let readCount = 0;
  let hasUnreadFolder = false;
  // The list grows while it is read: level by level.
  for (const { path, depth, isInRepository } of toRead) {
    if (readCount === maxFolders) {
      break;
    }
    readCount += 1;
    const { entries, isUnread } = await readEntries(join(folder, path));
    hasUnreadFolder = hasUnreadFolder || isUnread;
    const isRepository = entries.some(
      (entry) => entry.name === GIT_ENTRY && !entry.isSymbolicLink(),
    );
    if (isRepository) {
      repositories.push(path);
    }
    const isHeld = isInRepository || isRepository;
    for (const entry of entries) {
      const entryPath = join(path, entry.name);
      if (!entry.isDirectory()) {
        if (!isHeld) {
          looseFiles.push(entryPath);
        }
      } else if (
        depth < MAX_DEPTH &&
        entry.name !== GIT_ENTRY &&
        !SKIPPED_FOLDERS.includes(entry.name)
      ) {
        toRead.push({ path: entryPath, depth: depth + 1, isInRepository: isHeld });
      }
    }
  }
  return { repositories, looseFiles, isCut: readCount < toRead.length, hasUnreadFolder };
}

/** The entries of this folder, by name; none when it does not exist, or cannot be read. */
async function readEntries(folder: string): Promise<{ entries: Dirent[]; isUnread: boolean }> {
  let entries: Dirent[] = [];
  let isUnread = false;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error: unknown) {
    // A command may remove a folder during the search, or forbid its reading.
    isUnread = (error as NodeJS.ErrnoException).code !== NO_FOLDER_CODE;
  }
  entries.sort((one, other) => (one.name < other.name ? -1 : 1));
  return { entries, isUnread };
}
