/** HTTP status codes the core and the agent answer with, or that the agent reads from the core. */
export const HttpStatus = {
  unauthorized: 401,
  notFound: 404,
  upgradeRequired: 426,
  serviceUnavailable: 503,
} as const;
