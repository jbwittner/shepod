import {
  API_ERROR_MESSAGE_MAX_LENGTH,
  CommitSchema,
  PROFILE_FILES_MAX,
  ProfileFileSchema,
  ProfileSettingsSchema,
  SOUL_MAX_LENGTH,
  SubagentSchema,
} from "@jbwittner/shepod-common";
import { z } from "zod";

/** Whether an agent can use what the repository gives it. */
export const AgentResultKind = { ready: "ready", refused: "refused" } as const;

/** An explanation for the user. */
const MessageSchema = z.string().max(API_ERROR_MESSAGE_MAX_LENGTH);

/** What an agent receives, and what the front end shows of it. */
const AgentContentSchema = z.strictObject({
  settings: ProfileSettingsSchema,
  soul: z.string().max(SOUL_MAX_LENGTH).optional(),
  skills: z.array(
    z.strictObject({ name: z.string(), description: z.string(), folder: z.string() }),
  ),
  /** In full, limits included: the front end is shown their name and their description only. */
  subagents: z.array(SubagentSchema).max(PROFILE_FILES_MAX),
  /** The files of the skills. */
  files: z.array(ProfileFileSchema).max(PROFILE_FILES_MAX),
});

/** An agent of shepod.yaml: its folders, then its content or what is wrong with it. */
const AgentConfigurationSchema = z.strictObject({
  name: z.string(),
  profile: z.string().optional(),
  skillFolders: z.array(z.string()),
  result: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal(AgentResultKind.ready), content: AgentContentSchema }),
    z.strictObject({ kind: z.literal(AgentResultKind.refused), message: MessageSchema }),
  ]),
});

/** A skill of the repository, whether an agent uses it or not: its document, or what is wrong with it. */
const ListedSkillSchema = z.strictObject({
  folder: z.string(),
  name: z.string(),
  description: z.string().optional(),
  document: z.string().optional(),
  error: MessageSchema.optional(),
  /** The agents that use it. */
  users: z.array(z.string()),
});

/** What one commit says, errors included. Kept in the database, hence a schema to read it again. */
export const RepositoryConfigurationSchema = z.strictObject({
  commit: CommitSchema,
  /** Why no agent can use this version. */
  error: MessageSchema.optional(),
  agents: z.array(AgentConfigurationSchema),
  /** By folder; empty in a version stored before the skills were listed. */
  skills: z.array(ListedSkillSchema).default([]),
  /** Whether some skills were left out, because there are too many. */
  isSkillListCut: z.boolean().optional(),
});

export type ListedSkill = z.infer<typeof ListedSkillSchema>;
export type AgentContent = z.infer<typeof AgentContentSchema>;
export type AgentConfiguration = z.infer<typeof AgentConfigurationSchema>;
export type RepositoryConfiguration = z.infer<typeof RepositoryConfigurationSchema>;
