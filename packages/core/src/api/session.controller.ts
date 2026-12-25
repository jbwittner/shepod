import { createHash, timingSafeEqual } from "node:crypto";

import {
  CorePath,
  HttpStatus,
  log,
  LoginRequestSchema,
  type Session,
} from "@jbwittner/shepod-common";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";

import { actorOf, type ActorRequest, OWNER_ACTOR } from "./actor.ts";
import { Public } from "./public.decorator.ts";
import { DIGEST_ALGORITHM, SessionCookies } from "./session-cookies.ts";
import { SignInLimit } from "./sign-in-limit.ts";

/** Injection token of the front token, read from SHEPOD_FRONT_TOKEN at startup. */
export const FRONT_TOKEN = Symbol("FrontToken");

/** Name of the response header that sets a cookie. */
const SET_COOKIE_HEADER = "set-cookie";

/** Name of the response header that says how many seconds to wait. */
const RETRY_AFTER_HEADER = "retry-after";

/** Body of a 429, like those of Nest's own errors. */
const TOO_MANY_ATTEMPTS = { statusCode: HttpStatus.tooManyRequests, message: "Too Many Requests" };

/** The part of Express' response a route needs to set a header and still return its body. */
type HeaderSetter = { setHeader(name: string, value: string): unknown };

/** Sign-in, the signed-in actor, and sign-out of the front end. */
@Controller()
export class SessionController {
  readonly #frontToken: string;
  readonly #cookies: SessionCookies;
  readonly #limit: SignInLimit;

  /** A controller comparing with this front token, within this limit, and issuing these session cookies. */
  constructor(
    @Inject(FRONT_TOKEN) frontToken: string,
    cookies: SessionCookies,
    limit: SignInLimit,
  ) {
    this.#frontToken = frontToken;
    this.#cookies = cookies;
    this.#limit = limit;
  }

  /**
   * Signs in with the front token and sets the session cookie; 400 for another body, 401 for another token,
   * and 429 for any token, the right one too, after too many wrong ones.
   */
  @Public()
  @Post(CorePath.session)
  @HttpCode(HttpStatus.ok)
  signIn(@Body() body: unknown, @Res({ passthrough: true }) response: HeaderSetter): Session {
    const request = LoginRequestSchema.safeParse(body);
    if (!request.success) {
      throw new BadRequestException();
    }
    // Before the comparison: an answer that depends on the token would let it still be guessed.
    const retryAfterSeconds = this.#limit.retryAfterSeconds();
    if (retryAfterSeconds !== undefined) {
      response.setHeader(RETRY_AFTER_HEADER, String(retryAfterSeconds));
      throw new HttpException(TOO_MANY_ATTEMPTS, HttpStatus.tooManyRequests);
    }
    if (!isSameToken(request.data.token, this.#frontToken)) {
      this.#limit.recordFailure();
      if (this.#limit.retryAfterSeconds() !== undefined) {
        // Once per period, when the limit is reached.
        log("warn", "too many failed sign-ins: tokens are refused for a moment");
      }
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
