import { randomUUID } from "node:crypto";
import {
  chmodSync,
  type Dirent,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";

import {
  isProfileFilePath,
  log,
  PROFILE_BYTES_MAX,
  PROFILE_FILES_MAX,
  type ProfileFile,
  ProfileFolder,
} from "@jbwittner/shepod-common";

/** Folder of the agent's home that belongs to Shepod: what the owner of the disk keeps elsewhere is never touched. */
export const SHEPOD_FOLDER = ".shepod";

/** Folder of Shepod's that holds the profile. Claude names the skills after it, as in "profile:java". */
const PROFILE_FOLDER = "profile";

/** The file that says who the agent is: it can read it there, but Claude receives it as instructions. */
const SOUL_FILE = "SOUL.md";

/** Start of the name of what is to be removed: an old profile, or a file that was not put in its place. */
const REMOVED_PREFIX = "removed-profile-";

/** Permissions of the files, whatever the umask of the process. */
const FILE_MODE = 0o644;
const EXECUTABLE_MODE = 0o755;

/** The bits of a file's mode that are its permissions. */
const PERMISSION_BITS = 0o777;

/** A file to have in the folder. */
type WantedFile = { content: Buffer; mode: number };

/**
 * Gives the path of Shepod's folder in this home, made when it is missing and put in place of a link
 * or a file, which is logged. Throws when the disk refuses it.
 */
export function ensureShepodFolder(home: string): string {
  const folder = join(home, SHEPOD_FOLDER);
  if (!isFolder(folder)) {
    const isReplaced = lstatSync(folder, { throwIfNoEntry: false }) !== undefined;
    // A link would have Shepod write and delete elsewhere: only the link itself is removed.
    rmSync(folder, { force: true });
    mkdirSync(folder, { recursive: true });
    if (isReplaced) {
      log(
        "warn",
        "~/.shepod was a link or a file, now a folder: what a link named is not followed",
        {
          lost: "the conversations of codex kept there are no longer seen",
        },
      );
    }
  }
  return folder;
}

/**
 * Makes the agent's profile folder hold exactly these files, and gives its path. Only what differs
 * is written: a new version, or what a turn changed. Throws when the disk refuses it.
 */
export function updateProfileFolder(
  home: string,
  soul: string | undefined,
  files: readonly ProfileFile[],
): string {
  if (!files.every((file) => isProfileFilePath(file.path))) {
    throw new Error("a file of the profile is misplaced");
  }
  const wanted = new Map<string, WantedFile>();
  if (soul !== undefined) {
    wanted.set(SOUL_FILE, { content: Buffer.from(soul), mode: FILE_MODE });
  }
  for (const { path, content, isExecutable } of files) {
    const mode = isExecutable ? EXECUTABLE_MODE : FILE_MODE;
    wanted.set(path, { content: Buffer.from(content, "base64"), mode });
  }
  const shepodFolder = ensureShepodFolder(home);
  const folder = join(shepodFolder, PROFILE_FOLDER);
  try {
    writeFolder(folder, wanted);
  } catch {
    // A command may have left what cannot be changed nor deleted: moved, it is no longer in the way.
    renameSync(folder, join(shepodFolder, `${REMOVED_PREFIX}${randomUUID()}`));
    try {
      writeFolder(folder, wanted);
    } finally {
      clearRemovedFolders(home);
    }
  }
  return folder;
}

/** The contents of the skills and the sub-agents on the disk, in base64, within the bounds of a profile. */
export function readProfileFolder(home: string): string[] {
  const contents: string[] = [];
  let size = 0;
  try {
    for (const name of Object.values(ProfileFolder)) {
      for (const path of listFiles(join(home, SHEPOD_FOLDER, PROFILE_FOLDER, name))) {
        const fileSize = lstatSync(path).size;
        const fits = contents.length < PROFILE_FILES_MAX && size + fileSize <= PROFILE_BYTES_MAX;
        if (fits) {
          contents.push(readFileSync(path).toString("base64"));
          size += fileSize;
        }
      }
    }
  } catch (error: unknown) {
    // The core then sends what could not be read.
    log("warn", "the installed profile was not read", { reason: String(error) });
  }
  return contents;
}

/** Removes the old profiles that could not be deleted before; what still cannot be is left. Never throws. */
export function clearRemovedFolders(home: string): void {
  const shepodFolder = join(home, SHEPOD_FOLDER);
  let old: string[] = [];
  try {
    if (isFolder(shepodFolder)) {
      old = readdirSync(shepodFolder).filter((name) => name.startsWith(REMOVED_PREFIX));
    }
  } catch (error: unknown) {
    log("warn", "the old profiles were not listed", { reason: String(error) });
  }
  for (const name of old) {
    // One at a time: what cannot be deleted does not keep the next ones.
    try {
      rmSync(join(shepodFolder, name), { recursive: true, force: true });
    } catch (error: unknown) {
      log("warn", "an old profile was not removed", { reason: String(error) });
    }
  }
}

/** Whether this path is a folder, and not a link to one; false when nothing is there. */
function isFolder(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** Removes what this folder holds in excess, then writes the files that are missing or different. */
function writeFolder(folder: string, wanted: ReadonlyMap<string, WantedFile>): void {
  const folders = new Set<string>();
  for (const path of wanted.keys()) {
    for (let parent = posix.dirname(path); parent !== "."; parent = posix.dirname(parent)) {
      folders.add(parent);
    }
  }
  mkdirSync(folder, { recursive: true });
  if (!isFolder(folder)) {
    throw new Error("the profile is not a folder");
  }
  removeExcess(folder, "", folders, wanted);
  for (const [path, file] of wanted) {
    writeFile(folder, path, file);
  }
}

/** Removes every entry of this folder, at any depth, that is neither a wanted file nor one of these folders. */
function removeExcess(
  root: string,
  folder: string,
  folders: ReadonlySet<string>,
  wanted: ReadonlyMap<string, WantedFile>,
): void {
  for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
    const path = posix.join(folder, entry.name);
    const isWantedFolder = entry.isDirectory() && folders.has(path);
    const isWantedFile = entry.isFile() && wanted.has(path);
    if (isWantedFolder) {
      removeExcess(root, path, folders, wanted);
    } else if (!isWantedFile) {
      rmSync(join(root, path), { recursive: true, force: true });
    }
  }
}

/** Writes this file of the folder unless it is already right; replaced in one step, since a turn may be reading it. */
function writeFile(folder: string, name: string, { content, mode }: WantedFile): void {
  const path = join(folder, name);
  const stats: Stats | undefined = lstatSync(path, { throwIfNoEntry: false });
  const isRight =
    stats?.size === content.length &&
    (stats.mode & PERMISSION_BITS) === mode &&
    readFileSync(path).equals(content);
  if (!isRight) {
    // Beside the profile: a longer name than the file's own could be refused by the disk.
    const temporary = join(dirname(folder), `${REMOVED_PREFIX}${randomUUID()}`);
    mkdirSync(dirname(path), { recursive: true });
    try {
      writeFileSync(temporary, content);
      chmodSync(temporary, mode);
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

/** The files of this folder at any depth, without following a link; none when it is not a folder. */
function listFiles(folder: string): string[] {
  const files: string[] = [];
  if (isFolder(folder)) {
    const entries: Dirent[] = readdirSync(folder, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        files.push(...listFiles(path));
      } else if (entry.isFile()) {
        files.push(path);
      }
    }
  }
  return files;
}
