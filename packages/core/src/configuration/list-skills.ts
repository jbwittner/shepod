import { posix } from "node:path";

import {
  API_ERROR_MESSAGE_MAX_LENGTH,
  cutText,
  PROFILE_BYTES_MAX,
  PROFILE_PATH_MAX_LENGTH,
  ProfileFolder,
  SKILL_LIST_MAX,
  SKILL_NAME_MAX_LENGTH,
} from "@jbwittner/shepod-common";

import { ConfigurationError } from "./configuration-error.ts";
import { readText } from "./document.ts";
import type { AgentConfiguration, ListedSkill } from "./repository-configuration.ts";
import {
  checkIsFile,
  type RepositoryTree,
  type TreeFile,
  TreeFileKind,
} from "./repository-tree.ts";
import { readSkill, SKILL_FILE_NAME } from "./skill.ts";

/** The folder at the root of the repository whose skills are listed even when no agent uses them. */
const SHARED_SKILLS_FOLDER = "skills";

/** What separates the folders of a path in Git. */
const SEPARATOR = "/";

/** The skills of a repository, and whether some were left out. */
export type SkillList = { skills: ListedSkill[]; isCut: boolean };

/** A skill that is found but not read yet. */
type FoundSkill = { folder: string; file: TreeFile; users: string[] };

/**
 * The skills that these agents use, even one whose configuration is wrong, and those of skills/, by
 * folder. A wrong skill holds its error; rejects only when the repository can no longer be read.
 */
export async function listSkills(
  tree: RepositoryTree,
  agents: AgentConfiguration[],
): Promise<SkillList> {
  const { skills: found, isCut } = keepWithinBounds(findSkills(tree, agents));
  // Git may not have the content of a submodule: reading it would fail the whole check.
  const readable = found.filter(
    ({ file }) => file.kind === TreeFileKind.file && file.size <= PROFILE_BYTES_MAX,
  );
  const contents = await tree.read(readable.map(({ file }) => file));
  const contentOf = new Map(readable.map(({ folder }, index) => [folder, contents[index]]));
  const skills = found.map((skill) => toListedSkill(skill, contentOf.get(skill.folder)));
  return { skills, isCut };
}

/** Every skill to list, by folder. */
function findSkills(tree: RepositoryTree, agents: AgentConfiguration[]): FoundSkill[] {
  const documents = new Map<string, TreeFile>();
  for (const file of tree.files) {
    if (posix.basename(file.path) === SKILL_FILE_NAME) {
      documents.set(posix.dirname(file.path), file);
    }
  }
  const found: FoundSkill[] = [];
  for (const [folder, file] of documents) {
    const parent = posix.dirname(folder);
    const isInGroup = !documents.has(parent);
    const users = agents
      .filter((agent) =>
        foldersOf(agent).some((used) => used === folder || (isInGroup && used === parent)),
      )
      .map((agent) => agent.name);
    const isShared =
      folder.startsWith(`${SHARED_SKILLS_FOLDER}${SEPARATOR}`) && !isInsideSkill(folder, documents);
    if (users.length > 0 || isShared) {
      found.push({ folder, file, users });
    }
  }
  return found.sort(byFolder);
}

/** The folders where an agent takes its skills, its profile's own included. */
function foldersOf({ profile, skillFolders }: AgentConfiguration): string[] {
  const folders = [...skillFolders];
  if (profile !== undefined) {
    folders.push(posix.join(profile, ProfileFolder.skills));
  }
  return folders;
}

/** Whether a folder above this one, in skills/, is a skill: its documents are then files of that skill. */
function isInsideSkill(folder: string, documents: ReadonlyMap<string, TreeFile>): boolean {
  let isInside = false;
  let parent = posix.dirname(folder);
  while (parent.startsWith(`${SHARED_SKILLS_FOLDER}${SEPARATOR}`)) {
    isInside = isInside || documents.has(parent);
    parent = posix.dirname(parent);
  }
  return isInside;
}

/** The skills that fit in the list, by folder: those in use come first, the others share 1 MiB. */
function keepWithinBounds(found: FoundSkill[]): { skills: FoundSkill[]; isCut: boolean } {
  const used = found.filter(({ users }) => users.length > 0);
  const unused = found.filter(({ users }) => users.length === 0);
  const kept: FoundSkill[] = [];
  let unusedSize = 0;
  for (const skill of [...used, ...unused]) {
    // A document that is too large is not read: only its error is listed.
    let size = 0;
    if (skill.users.length === 0 && skill.file.size <= PROFILE_BYTES_MAX) {
      size = skill.file.size;
    }
    const isKept =
      kept.length < SKILL_LIST_MAX &&
      skill.folder.length <= PROFILE_PATH_MAX_LENGTH &&
      unusedSize + size <= PROFILE_BYTES_MAX;
    if (isKept) {
      kept.push(skill);
      unusedSize += size;
    }
  }
  return { skills: kept.sort(byFolder), isCut: kept.length < found.length };
}

/** What the list says of a skill: its document, or what is wrong with it. */
function toListedSkill({ folder, file, users }: FoundSkill, content?: Buffer): ListedSkill {
  let listed: ListedSkill;
  try {
    checkIsFile(file);
    if (file.size > PROFILE_BYTES_MAX) {
      throw new ConfigurationError(`\`${file.path}\` is larger than 1 MiB`);
    }
    const document = readText(file.path, content ?? Buffer.alloc(0));
    listed = { ...readSkill(folder, document), document, users };
  } catch (error: unknown) {
    if (!(error instanceof ConfigurationError)) {
      throw error;
    }
    listed = {
      folder,
      name: cutText(posix.basename(folder), SKILL_NAME_MAX_LENGTH),
      error: cutText(error.message, API_ERROR_MESSAGE_MAX_LENGTH),
      users,
    };
  }
  return listed;
}

/** Orders two skills by folder, the same way on every machine. */
function byFolder(first: FoundSkill, second: FoundSkill): number {
  let order = 0;
  if (first.folder < second.folder) {
    order = -1;
  } else if (first.folder > second.folder) {
    order = 1;
  }
  return order;
}
