import type { Actor } from "@jbwittner/shepod-common";
import { UnauthorizedException } from "@nestjs/common";

/** The only actor of V1: the person who installed Shepod. V2 will read accounts here instead. */
export const OWNER_ACTOR: Actor = { name: "owner" };

/** A request once SessionGuard let it through: it carries who makes it. */
export type ActorRequest = { actor?: Actor };

/** The actor SessionGuard placed on this request; throws Unauthorized when the route was not guarded. */
export function actorOf(request: ActorRequest): Actor {
  const actor = request.actor;
  if (actor === undefined) {
    throw new UnauthorizedException();
  }
  return actor;
}
