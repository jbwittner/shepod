import {
  AgentSettingsSchema,
  API_ERROR_MESSAGE_MAX_LENGTH,
  CommitSchema,
  PROFILE_FILES_MAX,
  ProfileFileSchema,
  SOUL_MAX_LENGTH,
} from "@jbwittner/shepod-common";
import { z } from "zod";

/** Whether an agent can use what the repository gives it. */
export const AgentResultKind = { ready: "ready", refused: "refused" } as const;

/** An explanation for the user. */
const MessageSchema = z.string().max(API_ERROR_MESSAGE_MAX_LENGTH);

/** What an agent receives with each turn, and what the front end shows of it. */
const AgentContentSchema = z.strictObject({
  settings: AgentSettingsSchema,
  soul: z.string().max(SOUL_MAX_LENGTH).optional(),
  skills: z.array(
    z.strictObject({ name: z.string(), description: z.string(), folder: z.string() }),
  ),
  subagents: z.array(z.strictObject({ name: z.string(), description: z.string() })),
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

/** What one commit says, errors included. Kept in the database, hence a schema to read it again. */
export const RepositoryConfigurationSchema = z.strictObject({
  commit: CommitSchema,
  /** Why no agent can use this version. */
  error: MessageSchema.optional(),
  agents: z.array(AgentConfigurationSchema),
});

export type AgentContent = z.infer<typeof AgentContentSchema>;
export type AgentConfiguration = z.infer<typeof AgentConfigurationSchema>;
export type RepositoryConfiguration = z.infer<typeof RepositoryConfigurationSchema>;
