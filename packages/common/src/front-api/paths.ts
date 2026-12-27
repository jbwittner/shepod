/** Paths the core serves on its front-end port. */
export const CorePath = {
  livez: "/livez",
  readyz: "/readyz",
  /** Every route of the JSON API starts with this prefix. */
  apiPrefix: "/api",
  agents: "/api/agents",
  /** Sign in (POST), read the signed-in actor (GET), sign out (DELETE). */
  session: "/api/session",
  /** List the conversations (GET), start one (POST). */
  conversations: "/api/conversations",
  /** What the core read in the configuration repository (GET). */
  configuration: "/api/configuration",
  /** Checks the repository at once (POST). */
  configurationCheck: "/api/configuration/check",
  /** Reads the document of one skill, whose folder is in the query (GET). */
  configurationSkill: "/api/configuration/skill",
} as const;

/** Paths of one conversation; given ":id", they are the core's route patterns. */
export const ConversationPath = {
  /** Path that reads the conversation (GET). */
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
  /** Path that answers the open question of its turn (POST). */
  answer(id: string): string {
    return `${CorePath.conversations}/${id}/answer`;
  },
  /** Path that reads the details of the command that started with the event of this number (GET). */
  command(id: string, number: string): string {
    return `${CorePath.conversations}/${id}/commands/${number}`;
  },
  /** Path of its event stream (GET, SSE). */
  events(id: string): string {
    return `${CorePath.conversations}/${id}/events`;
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
