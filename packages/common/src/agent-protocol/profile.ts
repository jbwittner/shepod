import { z } from "zod";

import { MessageType } from "./message-type.ts";

/** Longest description of what an agent is for. */
export const PROFILE_DESCRIPTION_MAX_LENGTH = 200;

/** Longest name of a model. */
export const MODEL_NAME_MAX_LENGTH = 128;

/** Highest limit of the model's steps in one message. */
export const MAX_TURNS_LIMIT = 1_000;

/** Longest SOUL.md, in characters. */
export const SOUL_MAX_LENGTH = 20_000;

/** Most files of profile and skills one agent receives. */
export const PROFILE_FILES_MAX = 200;

/** Largest total of these files, in bytes. */
export const PROFILE_BYTES_MAX = 1_048_576;

/** Longest path of one of these files. */
export const PROFILE_PATH_MAX_LENGTH = 512;

/** Longest name of a skill or a sub-agent. */
export const SKILL_NAME_MAX_LENGTH = 64;

/** Longest description of a skill or a sub-agent. */
export const SKILL_DESCRIPTION_MAX_LENGTH = 1_024;

/** A name of a skill or a sub-agent, which is also the one of its folder or its file. */
export const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;

/** Most names in a list of tools or skills, and its longest text: more than the header of a file can hold. */
export const SUBAGENT_NAMES_MAX = 65_536;

/** A group of base64 is 4 characters long, for 3 bytes. */
const BASE64_CHARACTERS = 4;
const BASE64_BYTES = 3;

/** Longest content of one file, in base64. */
const FILE_CONTENT_MAX_LENGTH = Math.ceil(PROFILE_BYTES_MAX / BASE64_BYTES) * BASE64_CHARACTERS;

/** The folders of a profile that an agent receives, as a Claude plugin names them. */
export const ProfileFolder = { skills: "skills", subagents: "agents" } as const;

/** What separates the folders of a path, on every system. */
const PATH_SEPARATOR = "/";

/** Names that stand for a folder, and would leave the profile. */
const FOLDER_REFERENCES = ["", ".", ".."];

/** Characters that no path holds: a separator of another system, and the end of a text for the system. */
const FORBIDDEN_CHARACTERS = /[\\\0]/;

/** A name or an alias of a model, which never looks like an option of a command. */
const MODEL_NAME_PATTERN = /^[a-z0-9][a-z0-9._:/@[\]-]*$/i;

/** A commit: SHA-1 or SHA-256, in full. */
const COMMIT_PATTERN = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

/** How much the model thinks. */
export const Effort = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
} as const;

/** What an agent may do: everything, or neither run a command nor write a file. */
export const Permissions = { all: "all", readOnly: "read-only" } as const;

/** The full identifier of a commit. */
export const CommitSchema = z.string().regex(COMMIT_PATTERN);

/** A model of the SDK; a wrong name is only known once the model is asked. */
export const ModelNameSchema = z.string().max(MODEL_NAME_MAX_LENGTH).regex(MODEL_NAME_PATTERN);

/** A limit of the model's steps in one message. */
export const MaxTurnsSchema = z.number().int().min(1).max(MAX_TURNS_LIMIT);

/**
 * The settings of profile.yaml. Strict: a typo must never disable a limit. The effort is always
 * written, so that no update of an SDK changes it in silence.
 */
export const ProfileSettingsSchema = z.strictObject({
  description: z.string().max(PROFILE_DESCRIPTION_MAX_LENGTH).optional(),
  effort: z.enum(Effort),
  maxTurns: MaxTurnsSchema.optional(),
  permissions: z.enum(Permissions).default(Permissions.all),
});

/** The same settings for an agent, which must be told its permissions. */
export const AgentSettingsSchema = ProfileSettingsSchema.extend({
  permissions: z.enum(Permissions),
});

/** True for a file inside the skills/ or agents/ folder of a profile, and nowhere else. */
export function isProfileFilePath(path: string): boolean {
  const [folder, ...names] = path.split(PATH_SEPARATOR);
  const folders: (string | undefined)[] = Object.values(ProfileFolder);
  const isInFolder = folders.includes(folder) && names.length > 0;
  const staysInside = !names.some((name) => FOLDER_REFERENCES.includes(name));
  const isShort = path.length <= PROFILE_PATH_MAX_LENGTH;
  return isInFolder && staysInside && isShort && !FORBIDDEN_CHARACTERS.test(path);
}

/** One file of a skill or a sub-agent. */
export const ProfileFileSchema = z.strictObject({
  path: z.string().refine(isProfileFilePath),
  /** In base64: a skill may hold images. */
  content: z.base64().max(FILE_CONTENT_MAX_LENGTH),
  isExecutable: z.boolean(),
});

/** More than spaces: an empty list of tools could mean every tool. */
const NameListTextSchema = z.string().max(SUBAGENT_NAMES_MAX).regex(/\S/);

/** Names of tools or skills, as Claude Code accepts them: a list, or a text with commas. */
const NameListSchema = z.union([
  NameListTextSchema,
  z.array(NameListTextSchema).min(1).max(SUBAGENT_NAMES_MAX),
]);

/**
 * A sub-agent, which each driver writes in its own format, with its settings in this order. Strict:
 * a misspelled limit would give it every tool.
 */
export const SubagentSchema = z.strictObject({
  name: z.string().max(SKILL_NAME_MAX_LENGTH).regex(SKILL_NAME_PATTERN),
  description: z.string().max(SKILL_DESCRIPTION_MAX_LENGTH).regex(/\S/),
  tools: NameListSchema.optional(),
  disallowedTools: NameListSchema.optional(),
  model: ModelNameSchema.optional(),
  effort: z.enum(Effort).optional(),
  maxTurns: MaxTurnsSchema.optional(),
  skills: NameListSchema.optional(),
  /** The text after the header of its file, maybe empty. */
  instructions: z.string().max(PROFILE_BYTES_MAX),
});

/** What an agent uses for one turn: its profile and its skills, all from one commit. */
export const TurnConfigurationSchema = z.strictObject({
  commit: CommitSchema,
  settings: AgentSettingsSchema,
  /** Added to the SDK's own instructions; absent when the profile has none. */
  soul: z.string().max(SOUL_MAX_LENGTH).optional(),
  subagents: z.array(SubagentSchema).max(PROFILE_FILES_MAX),
  /** The files of the skills. */
  files: z.array(ProfileFileSchema).max(PROFILE_FILES_MAX),
});

/** How the digest of a content is computed, on its base64 text. */
export const DIGEST_ALGORITHM = "sha256";

/** The digest of a content, in hexadecimal. */
export const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** The contents that an agent holds: those of the last configuration it received, found again on its disk. */
export const KnownContentsSchema = z.array(DigestSchema).max(PROFILE_FILES_MAX);

/** A file as it is sent: without its content when the agent holds it already. */
const SentFileSchema = ProfileFileSchema.extend({
  digest: DigestSchema,
  content: ProfileFileSchema.shape.content.optional(),
});

/** The core gives an agent its configuration: at the connection, then whenever it changes. */
export const ConfigurationMessageSchema = TurnConfigurationSchema.omit({ commit: true }).extend({
  type: z.literal(MessageType.configuration),
  /** Drawn from everything below: a turn names the configuration it must run with. */
  id: DigestSchema,
  files: z.array(SentFileSchema).max(PROFILE_FILES_MAX),
});

export type ConfigurationMessage = z.infer<typeof ConfigurationMessageSchema>;
export type EffortValue = (typeof Effort)[keyof typeof Effort];
export type AgentSettings = z.infer<typeof AgentSettingsSchema>;
export type ProfileFile = z.infer<typeof ProfileFileSchema>;
export type Subagent = z.infer<typeof SubagentSchema>;
export type TurnConfiguration = z.infer<typeof TurnConfigurationSchema>;
