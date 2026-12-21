import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";

import { type ActorRequest, OWNER_ACTOR } from "./actor.ts";
import { IS_PUBLIC_KEY } from "./public.decorator.ts";
import { SessionCookies } from "./session-cookies.ts";

/** Methods that change nothing: the only ones accepted without checking the Origin header. */
const SAFE_METHODS = ["GET", "HEAD", "OPTIONS"];

/** The part of an HTTP request the guard reads, and where it puts the actor. */
type GuardedRequest = ActorRequest & {
  method: string;
  headers: Record<string, string | string[] | undefined>;
};

/**
 * The single authentication gate of the core, on every route: a write must come from the page's own
 * origin, and a route not marked @Public() needs the session cookie; it then places the actor on the request.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  readonly #reflector: Reflector;
  readonly #cookies: SessionCookies;

  /** A guard reading the routes' @Public() marks and checking these session cookies. */
  constructor(reflector: Reflector, cookies: SessionCookies) {
    this.#reflector = reflector;
    this.#cookies = cookies;
  }

  /** True when the request may go on; throws Forbidden for a write from elsewhere, Unauthorized without a session. */
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const isWrite = !SAFE_METHODS.includes(request.method);
    const isForeignWrite = isWrite && !isSameOrigin(request.headers.origin, request.headers.host);
    if (isForeignWrite) {
      throw new ForbiddenException();
    }
    const isPublic =
      this.#reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true;
    const cookieHeader = request.headers.cookie;
    const isSignedIn = typeof cookieHeader === "string" && this.#cookies.isSignedIn(cookieHeader);
    const needsSession = !isPublic && !isSignedIn;
    if (needsSession) {
      throw new UnauthorizedException();
    }
    if (isSignedIn) {
      request.actor = OWNER_ACTOR;
    }
    return true;
  }
}

/**
 * True when the Origin header names the host the request was sent to: the page of this core, directly
 * or through the Vite proxy in development; false without an Origin, as a browser always sends one on writes.
 */
function isSameOrigin(
  origin: string | string[] | undefined,
  host: string | string[] | undefined,
): boolean {
  let isSame = false;
  const isComparable = typeof origin === "string" && typeof host === "string";
  if (isComparable && URL.canParse(origin)) {
    isSame = new URL(origin).host === host;
  }
  return isSame;
}
