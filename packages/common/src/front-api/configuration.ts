import { z } from "zod";

import {
  AgentSettingsSchema,
  CommitSchema,
  PROFILE_BYTES_MAX,
  PROFILE_FILES_MAX,
  PROFILE_PATH_MAX_LENGTH,
  SOUL_MAX_LENGTH,
} from "../agent-protocol/profile.ts";
import { FailureMessageSchema } from "../agent-protocol/turns.ts";

/** Longest address of the configuration repository. */
export const REPOSITORY_URL_MAX_LENGTH = 2_048;

/** Longest name of the branch to follow. */
export const BRANCH_MAX_LENGTH = 255;

/** Most agents that shepod.yaml may list. */
export const CONFIGURED_AGENTS_MAX = 256;

/** Most skill folders that one agent may list. */
export const SKILL_FOLDERS_MAX = 50;

/** Most skills that the list of the repository holds. */
export const SKILL_LIST_MAX = 200;

/** Longest name of an agent in shepod.yaml, where it may be anything. */
export const CONFIGURED_NAME_MAX_LENGTH = 200;

/** Longest name of a skill or a sub-agent. */
export const SKILL_NAME_MAX_LENGTH = 64;

/** Longest description of a skill or a sub-agent, as the front end shows it. */
export const SKILL_DESCRIPTION_MAX_LENGTH = 1_024;

/** A path of the repository. */
const RepositoryPathSchema = z.string().max(PROFILE_PATH_MAX_LENGTH);

/** What a skill and a sub-agent both say of themselves. */
const DESCRIBED_FIELDS: { name: z.ZodString; description: z.ZodString } = {
  name: z.string().max(SKILL_NAME_MAX_LENGTH),
  description: z.string().max(SKILL_DESCRIPTION_MAX_LENGTH),
};

/** An agent of shepod.yaml: its folders, and what is wrong with them. */
export const ConfiguredAgentSchema = z.strictObject({
  /** Any text: shepod.yaml may name an agent that the core does not know. */
  name: z.string().max(CONFIGURED_NAME_MAX_LENGTH),
  /** Whether the core knows an agent of this name. */
  isKnown: z.boolean(),
  /** Absent when shepod.yaml names none that can be used: the error says so. */
  profile: RepositoryPathSchema.optional(),
  skillFolders: z.array(RepositoryPathSchema).max(SKILL_FOLDERS_MAX),
  /** Why the agent takes no message. */
  error: FailureMessageSchema.optional(),
});

/** A skill of the repository, whether an agent uses it or not. */
export const RepositorySkillSchema = z.strictObject({
  /** Its folder in the repository, which tells it from another skill of the same name. */
  folder: RepositoryPathSchema,
  name: DESCRIBED_FIELDS.name,
  /** Absent when the skill is wrong: the error says why. */
  description: DESCRIBED_FIELDS.description.optional(),
  error: FailureMessageSchema.optional(),
  /** The agents of shepod.yaml that use it. */
  users: z.array(z.string().max(CONFIGURED_NAME_MAX_LENGTH)).max(CONFIGURED_AGENTS_MAX),
});

/** Response of GET /api/configuration/skill: the SKILL.md of one skill. */
export const SkillDocumentSchema = z.strictObject({
  folder: RepositoryPathSchema,
  document: z.string().max(PROFILE_BYTES_MAX),
});

/** Response of GET /api/configuration: what the core read in the repository, and when. */
export const ConfigurationSchema = z.strictObject({
  /** Absent when no repository is set: every agent then has the default settings. */
  repository: z
    .strictObject({
      url: z.string().max(REPOSITORY_URL_MAX_LENGTH),
      branch: z.string().max(BRANCH_MAX_LENGTH),
    })
    .optional(),
  /** The version in use; absent until the repository is read once. */
  version: z
    .strictObject({
      commit: CommitSchema,
      readAt: z.iso.datetime(),
      /** Why the whole version is unusable. */
      error: FailureMessageSchema.optional(),
    })
    .optional(),
  /** The last check since the core started; its error means that the version in use may be old. */
  lastCheck: z
    .strictObject({
      at: z.iso.datetime(),
      error: FailureMessageSchema.optional(),
      failingSince: z.iso.datetime().optional(),
    })
    .optional(),
  /** The agents of shepod.yaml only: an agent of the core that it ignores is in GET /api/agents. */
  agents: z.array(ConfiguredAgentSchema).max(CONFIGURED_AGENTS_MAX),
  /** The skills of the repository, by folder. */
  skills: z.array(RepositorySkillSchema).max(SKILL_LIST_MAX).default([]),
  /** Whether some skills were left out, because there are too many. */
  isSkillListCut: z.boolean().optional(),
});

/** What a check of the repository found. */
export const CheckOutcome = {
  newVersion: "new_version",
  unchanged: "unchanged",
  failed: "failed",
} as const;

/** Response of POST /api/configuration/check, once the check is over. */
export const ConfigurationCheckSchema = z.strictObject({
  outcome: z.enum(CheckOutcome),
  configuration: ConfigurationSchema,
});

/** Response of GET /api/configuration/agents/<name>: what this agent receives. */
export const AgentProfileSchema = z.strictObject({
  /** Any text, as in ConfiguredAgentSchema. */
  name: z.string().max(CONFIGURED_NAME_MAX_LENGTH),
  settings: AgentSettingsSchema,
  soul: z.string().max(SOUL_MAX_LENGTH).optional(),
  skills: z
    .array(
      z.strictObject({
        ...DESCRIBED_FIELDS,
        /** Its folder in the repository. */
        folder: RepositoryPathSchema,
        /** Its SKILL.md. */
        document: z.string().max(PROFILE_BYTES_MAX),
      }),
    )
    .max(PROFILE_FILES_MAX),
  subagents: z.array(z.strictObject(DESCRIBED_FIELDS)).max(PROFILE_FILES_MAX),
});

export type ConfiguredAgent = z.infer<typeof ConfiguredAgentSchema>;
export type RepositorySkill = z.infer<typeof RepositorySkillSchema>;
export type SkillDocument = z.infer<typeof SkillDocumentSchema>;
export type Configuration = z.infer<typeof ConfigurationSchema>;
export type ConfigurationCheck = z.infer<typeof ConfigurationCheckSchema>;
export type AgentProfile = z.infer<typeof AgentProfileSchema>;
