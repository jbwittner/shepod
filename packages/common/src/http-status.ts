/** HTTP status codes the core and the agent answer with, or that the agent reads from the core. */
export const HttpStatus = {
  ok: 200,
  created: 201,
  accepted: 202,
  noContent: 204,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  payloadTooLarge: 413,
  upgradeRequired: 426,
  tooManyRequests: 429,
  serviceUnavailable: 503,
} as const;
