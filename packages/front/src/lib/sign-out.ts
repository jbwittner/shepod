import { clearEveryDraft, type DraftStorage } from "./draft-store.ts";
import type { OpenInputs } from "./open-inputs.ts";
import type { PendingCancels } from "./pending-cancels.ts";
import { forgetReturnPath } from "./return-path.ts";

/** What this tab holds of the messages being edited. */
export type EditedTexts = { cancels: PendingCancels; inputs: OpenInputs };

/** Forgets the texts that this tab would give back later: signing out, here or in another tab, leaves none. */
export function forgetEditedTexts({ cancels, inputs }: EditedTexts): void {
  cancels.clear();
  inputs.clear();
}

/** What leaveBrowserClean needs: how the page is left, and the storages of the browser and of the tab. */
export type LeaveBrowserCleanOptions = {
  leave: () => Promise<void>;
  drafts: DraftStorage;
  session: Pick<Storage, "removeItem">;
};

/** Leaves the page after a sign-out, then removes the drafts and the return path, even when leaving fails. */
export async function leaveBrowserClean(options: LeaveBrowserCleanOptions): Promise<void> {
  try {
    await options.leave();
  } finally {
    // Not before: leaving keeps the path of the page, and saves the text of its input.
    clearEveryDraft(options.drafts);
    forgetReturnPath(options.session);
  }
}
