import { createHash, timingSafeEqual } from "node:crypto";

import { CorePath, HttpStatus, LoginRequestSchema, type Session } from "@jbwittner/shepod-common";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";

import { actorOf, type ActorRequest, OWNER_ACTOR } from "./actor.ts";
import { Public } from "./public.decorator.ts";
import { DIGEST_ALGORITHM, SessionCookies } from "./session-cookies.ts";

/** Injection token of the front token, read from SHEPOD_FRONT_TOKEN at startup. */
export const FRONT_TOKEN = Symbol("FrontToken");

/** Name of the response header that sets a cookie. */
const SET_COOKIE_HEADER = "set-cookie";

/** The part of Express' response a route needs to set a header and still return its body. */
type HeaderSetter = { setHeader(name: string, value: string): unknown };

/** Sign-in, the signed-in actor, and sign-out of the front end. */
@Controller()
export class SessionController {
  readonly #frontToken: string;
  readonly #cookies: SessionCookies;

  /** A controller comparing with this front token and issuing these session cookies. */
  constructor(@Inject(FRONT_TOKEN) frontToken: string, cookies: SessionCookies) {
    this.#frontToken = frontToken;
    this.#cookies = cookies;
  }

  /** Signs in with the front token and sets the session cookie; 400 for another body, 401 for another token. */
  @Public()
  @Post(CorePath.session)
  @HttpCode(HttpStatus.ok)
  signIn(@Body() body: unknown, @Res({ passthrough: true }) response: HeaderSetter): Session {
    const request = LoginRequestSchema.safeParse(body);
    if (!request.success) {
      throw new BadRequestException();
    }
    if (!isSameToken(request.data.token, this.#frontToken)) {
      throw new UnauthorizedException();
    }
    response.setHeader(SET_COOKIE_HEADER, this.#cookies.issue());
    return { actor: OWNER_ACTOR };
  }

  /** The signed-in actor; the guard answers 401 when signed out, which sends the front end to its sign-in page. */
  @Get(CorePath.session)
  read(@Req() request: ActorRequest): Session {
    return { actor: actorOf(request) };
  }

  /** Signs out by expiring the session cookie; open without a session, so that a stale cookie can be cleared. */
  @Public()
  @Delete(CorePath.session)
  @HttpCode(HttpStatus.noContent)
  signOut(@Res({ passthrough: true }) response: HeaderSetter): void {
    response.setHeader(SET_COOKIE_HEADER, this.#cookies.clear());
  }
}

/** True when the given token is the front token, compared in constant time whatever their lengths. */
function isSameToken(given: string, expected: string): boolean {
  // Hashing first gives both sides the same length, so the comparison reveals nothing about it.
  const givenHash = createHash(DIGEST_ALGORITHM).update(given).digest();
  const expectedHash = createHash(DIGEST_ALGORITHM).update(expected).digest();
  return timingSafeEqual(givenHash, expectedHash);
}
