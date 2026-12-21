/** Paths the core serves on its front-end port. */
export const CorePath = {
  livez: "/livez",
  readyz: "/readyz",
  /** Every route of the JSON API starts with this prefix. */
  apiPrefix: "/api",
  agents: "/api/agents",
} as const;
