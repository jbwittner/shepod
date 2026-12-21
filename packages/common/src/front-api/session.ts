import { z } from "zod";

/** Longest front token the core accepts at sign-in. */
export const LOGIN_TOKEN_MAX_LENGTH = 1024;

/** Longest name of an actor. */
export const ACTOR_NAME_MAX_LENGTH = 128;

/** Body of POST /api/session: the front token, as the core reads it from SHEPOD_FRONT_TOKEN. */
export const LoginRequestSchema = z.strictObject({
  token: z.string().min(1).max(LOGIN_TOKEN_MAX_LENGTH),
});

/** Who makes a request: in V1, always the person who installed Shepod. */
export const ActorSchema = z.strictObject({
  name: z.string().min(1).max(ACTOR_NAME_MAX_LENGTH),
});

/** Response of POST and GET /api/session: the signed-in actor. */
export const SessionSchema = z.strictObject({
  actor: ActorSchema,
});

export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type Actor = z.infer<typeof ActorSchema>;
export type Session = z.infer<typeof SessionSchema>;
