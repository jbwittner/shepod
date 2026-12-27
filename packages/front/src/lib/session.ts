import {
  type Actor,
  CorePath,
  HttpStatus,
  LoginRequestSchema,
  SessionSchema,
} from "@jbwittner/shepod-common";

/** The part of fetch these functions use: the browser's, SvelteKit's, or a fake in tests. */
export type Fetcher = (path: string, init?: RequestInit) => Promise<Response>;

/** Pages of the front end that the session moves a visitor between. */
export const FrontPath = { home: "/", login: "/login" } as const;

/** What a sign-in attempt gave. */
export const SignInResult = {
  signedIn: "signed_in",
  wrongToken: "wrong_token",
  cookieRefused: "cookie_refused",
  tooManyAttempts: "too_many_attempts",
  unreachable: "unreachable",
} as const;

/** One of the values of SignInResult. */
export type SignInResultValue = (typeof SignInResult)[keyof typeof SignInResult];

/** Shown when the core refuses a request because the session has ended. */
export const SESSION_ENDED_MESSAGE = "Your session has ended. Sign in again.";

/** Header that tells the core the body is JSON. */
export const JSON_HEADERS = { "content-type": "application/json" };

/** Whether the visitor is signed in, as the core answers GET /api/session. */
export const SessionStatus = {
  signedIn: "signed_in",
  signedOut: "signed_out",
  unreachable: "unreachable",
} as const;

/** The session as the front end knows it; the actor only when signed in. */
export type SessionState =
  | { status: typeof SessionStatus.signedIn; actor: Actor }
  | { status: typeof SessionStatus.signedOut }
  | { status: typeof SessionStatus.unreachable };

/**
 * Signs in with this token, then reads the session back; wrong_token when the core refuses it or it cannot be
 * one, too_many_attempts on a 429, cookie_refused when the browser kept no cookie, unreachable on an error.
 */
export async function signIn(token: string, fetcher: Fetcher): Promise<SignInResultValue> {
  let result: SignInResultValue = SignInResult.wrongToken;
  const request = LoginRequestSchema.safeParse({ token });
  if (request.success) {
    try {
      const response = await fetcher(CorePath.session, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(request.data),
      });
      const isRefused =
        response.status === HttpStatus.unauthorized || response.status === HttpStatus.badRequest;
      if (response.status === HttpStatus.ok) {
        // The browser drops a Secure cookie over plain HTTP outside localhost: the core accepted the
        // token, yet the next request would be signed out.
        const session = await readSession(fetcher);
        if (session.status === SessionStatus.signedIn) {
          result = SignInResult.signedIn;
        } else if (session.status === SessionStatus.signedOut) {
          result = SignInResult.cookieRefused;
        } else {
          result = SignInResult.unreachable;
        }
      } else if (isRefused) {
        result = SignInResult.wrongToken;
      } else if (response.status === HttpStatus.tooManyRequests) {
        result = SignInResult.tooManyAttempts;
      } else {
        result = SignInResult.unreachable;
      }
    } catch {
      result = SignInResult.unreachable;
    }
  }
  return result;
}

/** Asks the core who is signed in; unreachable when it does not answer or breaks the contract. */
export async function readSession(fetcher: Fetcher): Promise<SessionState> {
  let state: SessionState = { status: SessionStatus.unreachable };
  try {
    const response = await fetcher(CorePath.session);
    if (response.status === HttpStatus.unauthorized) {
      state = { status: SessionStatus.signedOut };
    } else if (response.status === HttpStatus.ok) {
      const session = SessionSchema.safeParse(await response.json());
      if (session.success) {
        state = { status: SessionStatus.signedIn, actor: session.data.actor };
      }
    }
  } catch {
    state = { status: SessionStatus.unreachable };
  }
  return state;
}

/** Signs out; false when the core does not answer or refuses, so the visitor may still be signed in. */
export async function signOut(fetcher: Fetcher): Promise<boolean> {
  let isSignedOut = false;
  try {
    const response = await fetcher(CorePath.session, { method: "DELETE" });
    isSignedOut = response.status === HttpStatus.noContent;
  } catch {
    // The core could not be reached: the visitor may still be signed in, so isSignedOut stays false.
  }
  return isSignedOut;
}

/**
 * The page a visitor on this path must go to: the sign-in page when signed out, the home page when
 * signed in on the sign-in page; undefined to stay, and always while the core cannot be reached.
 */
export function redirectFor(state: SessionState, pathname: string): string | undefined {
  let target: string | undefined;
  const isOnLogin = pathname === FrontPath.login;
  if (state.status === SessionStatus.signedOut && !isOnLogin) {
    target = FrontPath.login;
  } else if (state.status === SessionStatus.signedIn && isOnLogin) {
    target = FrontPath.home;
  }
  return target;
}

/** The line the sign-in form shows after an attempt; undefined once signed in. */
export function signInMessage(result: SignInResultValue): string | undefined {
  let message: string | undefined;
  if (result === SignInResult.wrongToken) {
    message = "This is not the access token of this instance.";
  } else if (result === SignInResult.cookieRefused) {
    message = "Your browser kept no session: open Shepod over HTTPS, or on localhost or 127.0.0.1.";
  } else if (result === SignInResult.tooManyAttempts) {
    message = "Too many wrong tokens were tried. Wait a minute, then try again.";
  } else if (result === SignInResult.unreachable) {
    message = "The core cannot be reached. Try again in a moment.";
  }
  return message;
}
