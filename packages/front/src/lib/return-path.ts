import { FrontPath } from "./session.ts";

/** Key of the path of the page that was left for the sign-in page, in the storage of the tab. */
const RETURN_PATH_STORAGE_KEY = "shepod.return-path";

/** The whole path of a conversation's page; its only group is the id, a UUID. */
const CONVERSATION_PATH =
  /^\/conversations\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Keeps the path of the page that is left for the sign-in page, in place of the previous one. The sign-in
 * page itself is ignored, as is a storage that refuses.
 */
export function keepReturnPath(storage: Pick<Storage, "setItem">, pathname: string): void {
  // Several readers notice the end of a session: the last one may speak once the page has left.
  if (pathname !== FrontPath.login) {
    try {
      storage.setItem(RETURN_PATH_STORAGE_KEY, pathname);
    } catch {
      // A blocked or full storage: signing in leads to the home page.
    }
  }
}

/** The id of the conversation to go back to, read once; undefined for the home page. */
export function takeReturnConversation(
  storage: Pick<Storage, "getItem" | "removeItem">,
): string | undefined {
  let id: string | undefined;
  try {
    const path = storage.getItem(RETURN_PATH_STORAGE_KEY) ?? "";
    storage.removeItem(RETURN_PATH_STORAGE_KEY);
    id = CONVERSATION_PATH.exec(path)?.[1];
  } catch {
    // A blocked storage: signing in leads to the home page.
  }
  return id;
}

/** Removes the path that was kept, if any; a storage that throws is ignored. */
export function forgetReturnPath(storage: Pick<Storage, "removeItem">): void {
  try {
    storage.removeItem(RETURN_PATH_STORAGE_KEY);
  } catch {
    // A blocked storage holds no path.
  }
}
