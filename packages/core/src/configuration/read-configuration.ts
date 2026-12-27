import { posix } from "node:path";

import {
  AgentProviderEnv,
  type AgentSettings,
  API_ERROR_MESSAGE_MAX_LENGTH,
  CONFIGURED_AGENTS_MAX,
  CONFIGURED_NAME_MAX_LENGTH,
  cutText,
  isProfileFilePath,
  PROFILE_BYTES_MAX,
  PROFILE_FILES_MAX,
  PROFILE_PATH_MAX_LENGTH,
  type ProfileFile,
  ProfileFolder,
  ProfileSettingsSchema,
  SKILL_FOLDERS_MAX,
  SOUL_MAX_LENGTH,
  type Subagent,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import { ConfigurationError } from "./configuration-error.ts";
import { checkSettings, readText, readYaml } from "./document.ts";
import { listSkills } from "./list-skills.ts";
import {
  type AgentConfiguration,
  type AgentContent,
  AgentResultKind,
  type RepositoryConfiguration,
} from "./repository-configuration.ts";
import { checkIsFile, type RepositoryTree, type TreeFile } from "./repository-tree.ts";
import { readSkill, SKILL_FILE_NAME } from "./skill.ts";
import { readSubagent } from "./subagent.ts";

/** The file at the root of the repository that gives each agent its folders. */
export const ROOT_FILE_NAME = "shepod.yaml";

/** The files of a profile's folder. */
const PROFILE_FILE_NAME = "profile.yaml";
const SOUL_FILE_NAME = "SOUL.md";

/** The end of the name of a sub-agent's file. */
const SUBAGENT_EXTENSION = ".md";

/** The version of shepod.yaml that this core reads. */
const ROOT_FILE_VERSION = 2;

/** The version whose profiles still named the provider and the model. */
const PREVIOUS_ROOT_FILE_VERSION = 1;

/** What the user does with a repository of the previous version. */
const PREVIOUS_VERSION_MESSAGE = `\`${ROOT_FILE_NAME}\` is in version ${PREVIOUS_ROOT_FILE_VERSION}: move \`provider\` and \`model\` to the variables of each agent, then write \`version: ${ROOT_FILE_VERSION}\``;

/** A setting of a profile that is now a variable of the agent. */
type MovedSetting = { setting: string; variable: string };

/** The settings of a profile that are now variables of the agent, in the order an error names them. */
const MOVED_SETTINGS: MovedSetting[] = [
  { setting: "provider", variable: AgentProviderEnv.provider },
  { setting: "model", variable: AgentProviderEnv.model },
];

/** The former setting that limited an agent: refused rather than ignored, since it was a protection. */
const FORMER_PERMISSIONS_SETTING = "permissions";

/** What the user does with a profile that still has it, whatever its value. */
const NO_PERMISSIONS_MESSAGE = `\`${FORMER_PERMISSIONS_SETTING}\` no longer exists: remove it. Every agent has every right in its container`;

/** The root of the repository, as normalize() writes it. */
const ROOT_FOLDER = ".";

/** What separates the folders of a path in Git. */
const SEPARATOR = "/";

/** The characters that Claude Code replaces by a dash in the name of a skill: two names may become one. */
const REPLACED_CHARACTERS = /[^a-z0-9_-]/gi;

/** The start of a path that leaves the folder it is relative to. */
const PARENT_FOLDER = "..";

/** A shepod.yaml of the previous version, whatever else it holds. */
const PreviousRootFileSchema = z.object({ version: z.literal(PREVIOUS_ROOT_FILE_VERSION) });

/** The version of shepod.yaml alone: it is read first, since it says what the rest may hold. */
const RootVersionSchema = z.object({ version: z.literal(ROOT_FILE_VERSION) });

/** shepod.yaml, whose agents are checked one by one: a wrong entry only concerns its own. */
export const RootFileSchema = z.strictObject({
  version: z.literal(ROOT_FILE_VERSION),
  agents: z.record(z.string(), z.unknown()),
});

/** The entry of an agent in shepod.yaml. */
export const AgentEntrySchema = z.strictObject({
  profile: z.string().min(1).max(PROFILE_PATH_MAX_LENGTH),
  skills: z
    .array(z.string().min(1).max(PROFILE_PATH_MAX_LENGTH))
    .max(SKILL_FOLDERS_MAX)
    .default([]),
});

/** The folders that shepod.yaml gives an agent, relative to the root. */
type AgentFolders = { profile: string; skillFolders: string[] };

/** The files of one skill, with its folder. */
type SkillFiles = { folder: string; files: TreeFile[] };

/** The files of an agent, found but not read yet. */
type AgentFiles = {
  profile: TreeFile;
  soul: TreeFile | undefined;
  subagents: TreeFile[];
  skills: SkillFiles[];
};

/** A commit whose contents are read and encoded once: agents share files, and each read starts a program. */
class KnownTree implements RepositoryTree {
  readonly files: readonly TreeFile[];
  readonly #tree: RepositoryTree;
  readonly #contents = new Map<string, Buffer>();
  readonly #texts = new Map<string, string>();

  /** The files of this commit, none of them read yet. */
  constructor(tree: RepositoryTree) {
    this.files = tree.files;
    this.#tree = tree;
  }

  /** The contents of these files, of which only the unknown ones are read, all together. */
  async read(files: readonly TreeFile[]): Promise<Buffer[]> {
    const unknown = files.filter((file) => !this.#contents.has(file.objectId));
    if (unknown.length > 0) {
      const contents = await this.#tree.read(unknown);
      unknown.forEach((file, index) => {
        this.#contents.set(file.objectId, contents[index] ?? Buffer.alloc(0));
      });
    }
    return files.map((file) => this.#contents.get(file.objectId) ?? Buffer.alloc(0));
  }

  /** The content of a file already read, in base64: the same text for every agent that uses it. */
  base64(file: TreeFile): string {
    let text = this.#texts.get(file.objectId);
    if (text === undefined) {
      text = (this.#contents.get(file.objectId) ?? Buffer.alloc(0)).toString("base64");
      this.#texts.set(file.objectId, text);
    }
    return text;
  }
}

/**
 * What this commit says for each agent of shepod.yaml, errors included: they are part of the
 * result. Rejects only when the repository itself can no longer be read.
 */
export async function readConfiguration(
  repositoryTree: RepositoryTree,
  commit: string,
): Promise<RepositoryConfiguration> {
  const tree = new KnownTree(repositoryTree);
  let configuration: RepositoryConfiguration;
  try {
    const entries = await readRootFile(tree);
    const agents: AgentConfiguration[] = [];
    for (const [name, entry] of entries) {
      agents.push(await readAgent(tree, name, entry));
    }
    const { skills, isCut } = await listSkills(tree, agents);
    configuration = { commit, agents, skills };
    if (isCut) {
      configuration.isSkillListCut = true;
    }
  } catch (error: unknown) {
    configuration = { commit, error: messageOf(error), agents: [], skills: [] };
  }
  return configuration;
}

/** The entries of shepod.yaml, by agent; throws ConfigurationError when it is unusable as a whole. */
async function readRootFile(tree: RepositoryTree): Promise<[string, unknown][]> {
  const file = findFile(tree, ROOT_FILE_NAME);
  if (file === undefined) {
    throw new ConfigurationError(`\`${ROOT_FILE_NAME}\` is missing`);
  }
  const text = await readFileText(tree, file);
  const value = readYaml(ROOT_FILE_NAME, text);
  checkVersion(value);
  const root = checkSettings(ROOT_FILE_NAME, RootFileSchema, value);
  const entries = Object.entries(root.agents);
  if (entries.length > CONFIGURED_AGENTS_MAX) {
    throw new ConfigurationError(
      `\`${ROOT_FILE_NAME}\`: \`agents\` must hold at most ${CONFIGURED_AGENTS_MAX} agents`,
    );
  }
  return entries;
}

/** Throws ConfigurationError when shepod.yaml is not in the version that this core reads. */
function checkVersion(value: unknown): void {
  const isPreviousVersion = PreviousRootFileSchema.safeParse(value).success;
  if (isPreviousVersion) {
    throw new ConfigurationError(PREVIOUS_VERSION_MESSAGE);
  }
  checkSettings(ROOT_FILE_NAME, RootVersionSchema, value);
}

/** One agent of shepod.yaml, with its content or what is wrong with it. */
async function readAgent(
  tree: KnownTree,
  fullName: string,
  entry: unknown,
): Promise<AgentConfiguration> {
  const name = cutText(fullName, CONFIGURED_NAME_MAX_LENGTH);
  const agent: AgentConfiguration = {
    name,
    skillFolders: [],
    result: { kind: AgentResultKind.refused, message: "" },
  };
  try {
    const folders = readFolders(name, entry);
    agent.profile = folders.profile;
    agent.skillFolders = folders.skillFolders;
    const files = findAgentFiles(tree, folders);
    checkBounds(files);
    await tree.read(allFiles(files));
    agent.result = { kind: AgentResultKind.ready, content: await readContent(tree, files) };
  } catch (error: unknown) {
    agent.result = { kind: AgentResultKind.refused, message: messageOf(error) };
  }
  return agent;
}

/** The folders of an entry of shepod.yaml, each once; throws ConfigurationError if one is outside. */
function readFolders(name: string, entry: unknown): AgentFolders {
  const parent = `agents.${name}`;
  const { profile, skills } = checkSettings(ROOT_FILE_NAME, AgentEntrySchema, entry, parent);
  const folders: AgentFolders = {
    profile: normalizeFolder(`${parent}.profile`, profile),
    skillFolders: [],
  };
  for (const skill of skills) {
    const folder = normalizeFolder(`${parent}.skills`, skill);
    if (!folders.skillFolders.includes(folder)) {
      folders.skillFolders.push(folder);
    }
  }
  return folders;
}

/** A folder written in one way only, without a final separator; throws when it leaves the repository. */
function normalizeFolder(setting: string, folder: string): string {
  const normalized = posix.normalize(folder);
  const isOutside =
    posix.isAbsolute(normalized) || normalized.split(SEPARATOR)[0] === PARENT_FOLDER;
  if (isOutside) {
    throw new ConfigurationError(`\`${ROOT_FILE_NAME}\`: \`${setting}\` leaves the repository`);
  }
  // join() keeps the final separator, which resolving against the root removes.
  return posix.relative(SEPARATOR, posix.resolve(SEPARATOR, normalized)) || ROOT_FOLDER;
}

/** Every file that an agent uses, without reading any; throws when one is missing or unsupported. */
function findAgentFiles(tree: RepositoryTree, folders: AgentFolders): AgentFiles {
  checkFolder(tree, folders.profile);
  const profilePath = posix.join(folders.profile, PROFILE_FILE_NAME);
  const profile = findFile(tree, profilePath);
  if (profile === undefined) {
    throw new ConfigurationError(`\`${profilePath}\` is missing`);
  }
  const soul = findFile(tree, posix.join(folders.profile, SOUL_FILE_NAME));
  const subagentsFolder = posix.join(folders.profile, ProfileFolder.subagents);
  checkFolder(tree, subagentsFolder);
  const subagents = filesOf(tree, subagentsFolder).filter(
    (file) => isDirectChild(subagentsFolder, file.path) && file.path.endsWith(SUBAGENT_EXTENSION),
  );
  subagents.forEach(checkIsFile);
  const skills = new Map<string, SkillFiles>();
  for (const skill of findSkills(tree, posix.join(folders.profile, ProfileFolder.skills))) {
    skills.set(skill.folder, skill);
  }
  for (const folder of folders.skillFolders) {
    const found = findSkills(tree, folder);
    if (found.length === 0) {
      throw new ConfigurationError(
        `\`${folder}\` holds no skill: \`${SKILL_FILE_NAME}\` is missing`,
      );
    }
    for (const skill of found) {
      skills.set(skill.folder, skill);
    }
  }
  return { profile, soul, subagents, skills: [...skills.values()] };
}

/** The skill of this folder, or those of its direct subfolders when it is a group; maybe none. */
function findSkills(tree: RepositoryTree, folder: string): SkillFiles[] {
  checkFolder(tree, folder);
  const files = filesOf(tree, folder);
  const skillFolders: string[] = [];
  const isSkill = files.some((file) => file.path === posix.join(folder, SKILL_FILE_NAME));
  if (isSkill) {
    skillFolders.push(folder);
  } else {
    for (const file of files) {
      const parent = posix.dirname(file.path);
      const isSkillOfGroup =
        posix.basename(file.path) === SKILL_FILE_NAME && isDirectChild(folder, parent);
      if (isSkillOfGroup) {
        skillFolders.push(parent);
      } else if (isDirectChild(folder, file.path)) {
        // A link or a submodule may stand for a skill, which must not go missing in silence.
        checkIsFile(file);
      }
    }
  }
  return skillFolders.map((skillFolder) => {
    if (skillFolder.length > PROFILE_PATH_MAX_LENGTH) {
      throw new ConfigurationError(`\`${skillFolder}\` is too long a path`);
    }
    const skillFiles = filesOf(tree, skillFolder);
    skillFiles.forEach(checkIsFile);
    return { folder: skillFolder, files: skillFiles };
  });
}

/** The files that an agent uses, all together. */
function allFiles({ profile, soul, subagents, skills }: AgentFiles): TreeFile[] {
  const main = [profile, soul].filter((file) => file !== undefined);
  return [...main, ...subagents, ...skills.flatMap((skill) => skill.files)];
}

/** Throws ConfigurationError when an agent uses too many files, or files that are too large. */
function checkBounds(files: AgentFiles): void {
  const all = allFiles(files).filter((file) => file !== files.profile);
  const size = all.reduce((total, file) => total + file.size, 0);
  if (all.length > PROFILE_FILES_MAX) {
    throw new ConfigurationError(
      `its profile and its skills hold more than ${PROFILE_FILES_MAX} files`,
    );
  }
  if (files.profile.size > PROFILE_BYTES_MAX) {
    throw new ConfigurationError(`\`${files.profile.path}\` is larger than 1 MiB`);
  }
  if (size > PROFILE_BYTES_MAX) {
    throw new ConfigurationError("its profile and its skills hold more than 1 MiB");
  }
}

/** Reads and checks the files of an agent; throws ConfigurationError for the first wrong one. */
async function readContent(tree: KnownTree, files: AgentFiles): Promise<AgentContent> {
  const content: AgentContent = {
    settings: await readSettings(tree, files.profile),
    skills: [],
    subagents: [],
    files: [],
  };
  const soul = await readSoul(tree, files.soul);
  if (soul !== undefined) {
    content.soul = soul;
  }
  const subagentPaths = new Map<string, string>();
  let subagentsSize = 0;
  for (const file of files.subagents) {
    const text = await readFileText(tree, file);
    const subagent = readSubagent(file.path, text);
    claimName(subagentPaths, subagent.name, file.path, "sub-agent");
    subagentsSize += sizeOf(subagent);
    // Checked again: a header that repeats a value by its alias is much larger once read.
    if (subagentsSize > PROFILE_BYTES_MAX) {
      throw new ConfigurationError(`\`${file.path}\`: the sub-agents hold more than 1 MiB`);
    }
    content.subagents.push(subagent);
  }
  const skillFolders = new Map<string, string>();
  for (const skillFiles of files.skills) {
    const documentPath = posix.join(skillFiles.folder, SKILL_FILE_NAME);
    const document = skillFiles.files.filter((file) => file.path === documentPath);
    const [buffer] = await tree.read(document);
    const skill = readSkill(skillFiles.folder, readText(documentPath, buffer ?? Buffer.alloc(0)));
    const claudeName = skill.name.replace(REPLACED_CHARACTERS, "-");
    claimName(skillFolders, claudeName, skillFiles.folder, "skill");
    content.skills.push(skill);
    for (const file of skillFiles.files) {
      content.files.push(toProfileFile(skill, file, tree.base64(file)));
    }
  }
  return content;
}

/** The size of a sub-agent as it is sent, in bytes, without the escapes of its instructions. */
function sizeOf({ instructions, ...settings }: Subagent): number {
  return Buffer.byteLength(JSON.stringify(settings)) + Buffer.byteLength(instructions);
}

/** The settings of a profile.yaml; throws ConfigurationError when one is missing or wrong. */
async function readSettings(tree: RepositoryTree, file: TreeFile): Promise<AgentSettings> {
  // An empty file has no value: the first missing setting is then named.
  const value = readYaml(file.path, await readFileText(tree, file)) ?? {};
  checkFormerSettings(file.path, value);
  return checkSettings(file.path, ProfileSettingsSchema, value);
}

/** Throws ConfigurationError for a setting that left the profiles, to say what replaces it. */
function checkFormerSettings(path: string, value: unknown): void {
  const isGroup = typeof value === "object" && value !== null;
  if (isGroup) {
    const moved = MOVED_SETTINGS.find(({ setting }) => Object.hasOwn(value, setting));
    if (moved !== undefined) {
      throw new ConfigurationError(
        `\`${path}\`: \`${moved.setting}\` is now the variable \`${moved.variable}\` of the agent`,
      );
    }
    if (Object.hasOwn(value, FORMER_PERMISSIONS_SETTING)) {
      throw new ConfigurationError(`\`${path}\`: ${NO_PERMISSIONS_MESSAGE}`);
    }
  }
}

/** The text of a SOUL.md; undefined when there is none or when it is blank. */
async function readSoul(
  tree: RepositoryTree,
  file: TreeFile | undefined,
): Promise<string | undefined> {
  let soul: string | undefined;
  if (file !== undefined) {
    const text = await readFileText(tree, file);
    if (text.length > SOUL_MAX_LENGTH) {
      throw new ConfigurationError(
        `\`${file.path}\` must hold at most ${SOUL_MAX_LENGTH} characters`,
      );
    }
    if (text.trim() !== "") {
      soul = text;
    }
  }
  return soul;
}

/** A file of a skill at the path the agent writes, in a folder that has the name of the skill. */
function toProfileFile(
  skill: AgentContent["skills"][number],
  file: TreeFile,
  content: string,
): ProfileFile {
  const relativePath = posix.relative(skill.folder, file.path);
  const path = `${ProfileFolder.skills}/${skill.name}/${relativePath}`;
  if (!isProfileFilePath(path)) {
    throw new ConfigurationError(`\`${skill.folder}\` holds a file whose name is not supported`);
  }
  return { path, content, isExecutable: file.isExecutable };
}

/** Records who has this name; throws when another one does, since a folder may ignore the case. */
function claimName(owners: Map<string, string>, name: string, path: string, kind: string): void {
  const key = name.toLowerCase();
  const owner = owners.get(key);
  if (owner !== undefined) {
    throw new ConfigurationError(
      `\`${owner}\` and \`${path}\` both hold a ${kind} named \`${name}\``,
    );
  }
  owners.set(key, path);
}

/** The text of a small file; throws ConfigurationError when it is too large or not a text. */
async function readFileText(tree: RepositoryTree, file: TreeFile): Promise<string> {
  if (file.size > PROFILE_BYTES_MAX) {
    throw new ConfigurationError(`\`${file.path}\` is larger than 1 MiB`);
  }
  const [content] = await tree.read([file]);
  return readText(file.path, content ?? Buffer.alloc(0));
}

/** The file at this path; undefined when there is none, an error when it is a link or a submodule. */
function findFile(tree: RepositoryTree, path: string): TreeFile | undefined {
  const file = tree.files.find((one) => one.path === path);
  if (file !== undefined) {
    checkIsFile(file);
  }
  return file;
}

/** Every entry under this folder, at any depth. */
function filesOf(tree: RepositoryTree, folder: string): TreeFile[] {
  let files = [...tree.files];
  if (folder !== ROOT_FOLDER) {
    files = files.filter((file) => file.path.startsWith(`${folder}${SEPARATOR}`));
  }
  return files;
}

/** Throws when this folder, or one that holds it, is in fact a link or a submodule. */
function checkFolder(tree: RepositoryTree, folder: string): void {
  for (const file of tree.files) {
    const isOnTheWay = folder === file.path || folder.startsWith(`${file.path}${SEPARATOR}`);
    if (isOnTheWay) {
      checkIsFile(file);
    }
  }
}

/** Whether this path is directly in this folder. */
function isDirectChild(folder: string, path: string): boolean {
  return path !== folder && posix.dirname(path) === folder;
}

/** The message of an error in the files; any other error is thrown again. */
function messageOf(error: unknown): string {
  if (!(error instanceof ConfigurationError)) {
    throw error;
  }
  return cutText(error.message, API_ERROR_MESSAGE_MAX_LENGTH);
}
