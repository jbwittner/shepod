import { type CustomDecorator, SetMetadata } from "@nestjs/common";

/** Metadata key that marks a route open without a session. */
export const IS_PUBLIC_KEY = "shepod:isPublic";

/** Opens a route or a controller without a session: health probes, sign-in, sign-out. */
export function Public(): CustomDecorator {
  return SetMetadata(IS_PUBLIC_KEY, true);
}
