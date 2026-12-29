import type { ChangedFileName } from "../agent-protocol/changes.ts";

/** Paths the core serves on its front-end port. */
export const CorePath = {
  livez: "/livez",
  readyz: "/readyz",
  /** Every route of the JSON API starts with this prefix. */
  apiPrefix: "/api",
  agents: "/api/agents",
  /** How much of each subscription is used (GET). */
  quotas: "/api/quotas",
  /** Sign in (POST), read the signed-in actor (GET), sign out (DELETE). */
  session: "/api/session",
  /** List the conversations (GET), start one (POST). */
  conversations: "/api/conversations",
  /** Sends the core a file, before the message that names it (POST). */
  attachments: "/api/attachments",
  /** What the core read in the configuration repository (GET). */
  configuration: "/api/configuration",
  /** Checks the repository at once (POST). */
  configurationCheck: "/api/configuration/check",
  /** Reads the document of one skill, whose folder is in the query (GET). */
  configurationSkill: "/api/configuration/skill",
} as const;

/** Names of the repository and of the file in the query of a diff. */
export const REPOSITORY_PARAMETER = "repository";
export const PATH_PARAMETER = "path";

/** Paths of one conversation; given ":id", they are the core's route patterns. */
export const ConversationPath = {
  /** Path that reads the conversation (GET), or deletes it (DELETE). */
  conversation(id: string): string {
    return `${CorePath.conversations}/${id}`;
  },
  /** Path that sends it a message (POST). */
  turns(id: string): string {
    return `${CorePath.conversations}/${id}/turns`;
  },
  /** Path that stops its turn in progress (POST). */
  stop(id: string): string {
    return `${CorePath.conversations}/${id}/stop`;
  },
  /** Path that cancels one of its messages, before it starts (POST). */
  cancel(id: string): string {
    return `${CorePath.conversations}/${id}/cancel`;
  },
  /** Path that answers the open question of its turn (POST). */
  answer(id: string): string {
    return `${CorePath.conversations}/${id}/answer`;
  },
  /** Path that reads the details of the command that started with the event of this number (GET). */
  command(id: string, number: string): string {
    return `${CorePath.conversations}/${id}/commands/${number}`;
  },
  /** Path that asks its agent what changed in its folder (GET). */
  changes(id: string): string {
    return `${CorePath.conversations}/${id}/changes`;
  },
  /** Path that asks its agent the diff of a file, without the query that names it (GET). */
  diff(id: string): string {
    return `${ConversationPath.changes(id)}/diff`;
  },
  /** The same with the query that names this file. */
  fileDiff(id: string, { repository, path }: ChangedFileName): string {
    const query = new URLSearchParams({
      [REPOSITORY_PARAMETER]: repository,
      [PATH_PARAMETER]: path,
    });
    return `${ConversationPath.diff(id)}?${query.toString()}`;
  },
  /** Path that asks its agent what its deletion would lose (GET). */
  loss(id: string): string {
    return `${CorePath.conversations}/${id}/loss`;
  },
  /** Path of its event stream (GET, SSE). */
  events(id: string): string {
    return `${CorePath.conversations}/${id}/events`;
  },
} as const;

/** Paths of one file attached to a message; given ":id", they are the core's route patterns. */
export const AttachmentPath = {
  /** Path that reads its content (GET), or removes it while no message has it (DELETE). */
  attachment(id: string): string {
    return `${CorePath.attachments}/${id}`;
  },
} as const;

/** Name of the folder of a skill in the query of its path. */
export const SKILL_FOLDER_PARAMETER = "folder";

/** Paths of one part of the configuration. */
export const ConfigurationPath = {
  /** Path that reads what the agent receives (GET); given ":name", it is the core's route pattern. */
  agentProfile(name: string): string {
    return `${CorePath.configuration}/agents/${name}`;
  },
  /** Path that reads the document of the skill of this folder (GET). */
  skill(folder: string): string {
    return `${CorePath.configurationSkill}?${SKILL_FOLDER_PARAMETER}=${encodeURIComponent(folder)}`;
  },
} as const;
