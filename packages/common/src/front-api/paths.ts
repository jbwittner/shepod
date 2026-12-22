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
  /** Path of its event stream (GET, SSE). */
  events(id: string): string {
    return `${CorePath.conversations}/${id}/events`;
  },
} as const;

/** Paths of one agent's configuration; given ":name", they are the core's route patterns. */
export const ConfigurationPath = {
  /** Path that reads what the agent receives with each turn (GET). */
  agentProfile(name: string): string {
    return `${CorePath.configuration}/agents/${name}`;
  },
} as const;
