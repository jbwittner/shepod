import { redirect } from "@sveltejs/kit";

import { openStorage } from "#lib/browser-storage.ts";
import { keepReturnPath } from "#lib/return-path.ts";
import { FrontPath, readSession, redirectFor, type SessionState } from "#lib/session.ts";

import type { LayoutLoad } from "./$types";

// Fully client-side application: no server rendering, the core serves static files.
export const ssr = false;

/** HTTP status of SvelteKit's redirect: go there with the same request. */
const TEMPORARY_REDIRECT = 307;

/** Reads the session before any page: a signed-out visitor goes to the sign-in page, and back once signed in. */
export const load: LayoutLoad = async ({ fetch, url }): Promise<{ session: SessionState }> => {
  const session = await readSession(fetch);
  const target = redirectFor(session, url.pathname);
  if (target === FrontPath.login) {
    keepReturnPath(
      openStorage(() => sessionStorage),
      url.pathname,
    );
  }
  if (target !== undefined) {
    // SvelteKit's redirect works by throwing: it is not a return.
    redirect(TEMPORARY_REDIRECT, target);
  }
  return { session };
};
