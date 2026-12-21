import { timingSafeEqual } from "node:crypto";
import { AUTHORIZATION_HEADER, readBearerToken } from "@jbwittner/shepod-agent-protocol";
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { AGENT_OPTIONS, type AgentModuleOptions } from "../config/agent-options.ts";

/** The part of an HTTP request the guard reads. */
type RequestHeaders = { headers: Record<string, string | string[] | undefined> };

/** Lets a request through only when it carries the agent's core token: the core alone calls /status. */
@Injectable()
export class CoreTokenGuard implements CanActivate {
  readonly #readToken: () => string | undefined;

  /** A guard comparing with the token these options read on each call. */
  constructor(@Inject(AGENT_OPTIONS) options: Pick<AgentModuleOptions, "readToken">) {
    this.#readToken = options.readToken;
  }

  /** True with the core token; throws Unauthorized otherwise, which the route answers without details. */
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestHeaders>();
    const header = request.headers[AUTHORIZATION_HEADER];
    let given: string | undefined;
    if (typeof header === "string") {
      given = readBearerToken(header);
    }
    const isAuthorized = isCoreToken(given, this.#readToken());
    if (!isAuthorized) {
      throw new UnauthorizedException();
    }
    return true;
  }
}

/** True when the given token is the agent's core token, compared in constant time. */
function isCoreToken(given: string | undefined, expected: string | undefined): boolean {
  let isSame = false;
  if (given !== undefined && expected !== undefined) {
    const givenBytes = Buffer.from(given);
    const expectedBytes = Buffer.from(expected);
    if (givenBytes.length === expectedBytes.length) {
      isSame = timingSafeEqual(givenBytes, expectedBytes);
    }
  }
  return isSame;
}
