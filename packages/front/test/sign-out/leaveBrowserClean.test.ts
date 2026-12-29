import { describe, expect, it } from "vitest";

import { saveDraft } from "../../src/lib/draft-store.ts";
import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { keepReturnPath } from "../../src/lib/return-path.ts";
import { type EditedTexts, leaveBrowserClean } from "../../src/lib/sign-out.ts";
import { SignOutState } from "../../src/lib/sign-out-state.ts";
import {
  CONVERSATION_ID,
  DRAFT_KEY,
  draftUploadsOf,
  FakeStorage,
  savedDraft,
  SECOND_TURN,
} from "../helpers.ts";

/** What leaveBrowserClean needs of a tab, in a browser with a theme and a draft. */
type FakeBrowser = {
  drafts: FakeStorage;
  session: FakeStorage;
  texts: EditedTexts;
  state: SignOutState;
  /** What a page writes in the storages when it is left. */
  writeOnLeave: () => void;
};

/** A browser with a theme and a draft, and what a page writes in its storages when it is left. */
function browserOf(): FakeBrowser {
  const drafts = new FakeStorage();
  drafts.setItem("shepod.theme", "light");
  drafts.setItem("shepod.draft.new", savedDraft("Saved long before"));
  const session = new FakeStorage();
  const writeOnLeave = (): void => {
    keepReturnPath(session, `/conversations/${CONVERSATION_ID}`);
    saveDraft(drafts, CONVERSATION_ID, { text: "Typed just before" }, 1);
  };
  const texts = {
    cancels: new PendingCancels(),
    inputs: new OpenInputs(),
    uploads: draftUploadsOf(),
  };
  return { drafts, session, texts, state: new SignOutState(), writeOnLeave };
}

describe("leaveBrowserClean", () => {
  it("leaves no draft nor return path, even written while the page is left, and keeps the theme", async () => {
    const { writeOnLeave, ...browser } = browserOf();
    const { drafts, session } = browser;
    const leave = async (): Promise<void> => {
      await Promise.resolve();
      writeOnLeave();
    };
    await leaveBrowserClean({ leave, ...browser });
    expect(drafts.changes.map((change) => change.key)).toContain(DRAFT_KEY);
    expect([...drafts.entries.keys()]).toEqual(["shepod.theme"]);
    expect(session.length).toBe(0);
  });

  it("clears both when the page cannot be left, and says why", async () => {
    const { writeOnLeave, ...browser } = browserOf();
    const { drafts, session } = browser;
    const leave = (): Promise<void> => {
      writeOnLeave();
      return Promise.reject(new Error("navigation failed"));
    };
    await expect(leaveBrowserClean({ leave, ...browser })).rejects.toThrow("navigation failed");
    expect([...drafts.entries.keys()]).toEqual(["shepod.theme"]);
    expect(session.length).toBe(0);
  });

  it("has the inputs save nothing from before the page is left, and forgets the edited texts", async () => {
    const { writeOnLeave: _writeOnLeave, ...browser } = browserOf();
    const edit = browser.texts.cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    const seen: boolean[] = [];
    const leave = (): Promise<void> => {
      seen.push(browser.state.isLeaving);
      return Promise.resolve();
    };
    await leaveBrowserClean({ leave, ...browser });
    expect(seen).toEqual([true]);
    // Not over yet: a navigation that another one replaces says too early that the page is left.
    expect(browser.state.isLeaving).toBe(true);
    expect(browser.texts.cancels.confirm(edit)).toBe(false);
  });

  it("still leaves the page when the browser blocks its storages", async () => {
    const { writeOnLeave, ...browser } = browserOf();
    browser.drafts.isBlocked = true;
    browser.session.isBlocked = true;
    let isLeft = false;
    const leave = (): Promise<void> => {
      writeOnLeave();
      isLeft = true;
      return Promise.resolve();
    };
    await expect(leaveBrowserClean({ leave, ...browser })).resolves.toBeUndefined();
    expect(isLeft).toBe(true);
  });
});
