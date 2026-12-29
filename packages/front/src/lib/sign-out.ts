import { areDraftsCleared, clearEveryDraft, type DraftStorage } from "./draft-store.ts";
import type { DraftUploads } from "./draft-uploads.ts";
import type { OpenInputs } from "./open-inputs.ts";
import type { PendingCancels } from "./pending-cancels.ts";
import { forgetReturnPath } from "./return-path.ts";
import { FrontPath } from "./session.ts";
import type { SignOutState } from "./sign-out-state.ts";

/** What this tab holds of the messages being written or edited. */
export type EditedTexts = {
  cancels: PendingCancels;
  inputs: OpenInputs;
  uploads: DraftUploads;
};

/** Forgets the texts and files that this tab would give back later: a sign-out, here or elsewhere, leaves none. */
export function forgetEditedTexts({ cancels, inputs, uploads }: EditedTexts): void {
  cancels.clear();
  inputs.clear();
  uploads.clear();
}

/** What a sign-out ends in a tab: its state, its texts and its storage; and how the page is left. */
export type SignOutOptions = {
  leave: () => Promise<void>;
  session: Pick<Storage, "removeItem">;
  texts: EditedTexts;
  state: SignOutState;
};

/** What leaveBrowserClean needs: this tab, and the drafts of the browser. */
export type LeaveBrowserCleanOptions = SignOutOptions & { drafts: DraftStorage };

/**
 * Leaves the page once the core has ended the session, then removes the drafts, which tells the other tabs,
 * and the return path, even when leaving fails.
 */
export async function leaveBrowserClean(options: LeaveBrowserCleanOptions): Promise<void> {
  // First: a navigation that a newer one replaces ends early, and the page may still save its text.
  options.state.begin();
  forgetEditedTexts(options.texts);
  try {
    await options.leave();
  } finally {
    clearEveryDraft(options.drafts);
    forgetReturnPath(options.session);
  }
}

/** What followSignOut needs: this tab, and the path of its page. */
export type FollowSignOutOptions = SignOutOptions & { pathname: string };

/**
 * When this change of the storage says that another tab has signed out, forgets what this one keeps, and
 * leaves its page unless it is the sign-in page. Clears no draft: the other tabs would hear of it again.
 */
export async function followSignOut(
  event: Pick<StorageEvent, "key" | "newValue">,
  options: FollowSignOutOptions,
): Promise<void> {
  if (areDraftsCleared(event)) {
    forgetEditedTexts(options.texts);
    forgetReturnPath(options.session);
    if (options.pathname !== FrontPath.login) {
      options.state.begin();
      await options.leave();
    }
  }
}

/** Once a page is shown, ends the sign-out that led to it, if any, and forgets the path kept meanwhile. */
export function finishSignOut({ state, session }: Pick<SignOutOptions, "state" | "session">): void {
  if (state.isLeaving) {
    // A reader that noticed the end of the session may have kept it since.
    forgetReturnPath(session);
    state.end();
  }
}
