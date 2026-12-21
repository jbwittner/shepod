/** Paths the core serves on its front-end port. */
export const CorePath = {
  livez: "/livez",
  readyz: "/readyz",
  /** Every route of the JSON API starts with this prefix. */
  apiPrefix: "/api",
  agents: "/api/agents",
  /** Sign in (POST), read the signed-in actor (GET), sign out (DELETE). */
  session: "/api/session",
} as const;
