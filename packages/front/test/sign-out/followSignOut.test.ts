import { describe, expect, it } from "vitest";

import { clearEveryDraft, DRAFTS_CLEARED_KEY } from "../../src/lib/draft-store.ts";
import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { keepReturnPath } from "../../src/lib/return-path.ts";
import { followSignOut } from "../../src/lib/sign-out.ts";
import { SignOutState } from "../../src/lib/sign-out-state.ts";
import {
  CONVERSATION_ID,
  DRAFT_KEY,
  draftUploadsOf,
  FakeStorage,
  SECOND_TURN,
  type StorageChange,
} from "../helpers.ts";

const PATH = `/conversations/${CONVERSATION_ID}`;

/** A tab on this page that has a return path and an edit in progress, and what it does with changes of the storage. */
class FakeTab {
  readonly session = new FakeStorage();
  readonly state = new SignOutState();
  readonly cancels = new PendingCancels();
  readonly edit = this.cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
  /** Whether the page was leaving for good each time it went to the sign-in page. */
  readonly departures: boolean[] = [];
  private readonly pathname: string;

  /** A tab on the page of this path. */
  constructor(pathname: string) {
    this.pathname = pathname;
    keepReturnPath(this.session, PATH);
  }

  /** Hears of these changes of another tab, in order. */
  async hear(changes: StorageChange[]): Promise<void> {
    for (const change of changes) {
      await followSignOut(change, {
        pathname: this.pathname,
        leave: () => {
          this.departures.push(this.state.isLeaving);
          return Promise.resolve();
        },
        session: this.session,
        texts: { cancels: this.cancels, inputs: new OpenInputs(), uploads: draftUploadsOf() },
        state: this.state,
      });
    }
  }
}

/** What the other tabs hear of a sign-out. */
function signOutChanges(): StorageChange[] {
  const storage = new FakeStorage();
  clearEveryDraft(storage);
  return storage.changes;
}

describe("followSignOut", () => {
  it("leaves an app page once, keeping no return path nor text to give back", async () => {
    const tab = new FakeTab(PATH);
    await tab.hear(signOutChanges());
    expect(tab.departures).toEqual([true]);
    expect(tab.session.length).toBe(0);
    expect(tab.cancels.confirm(tab.edit)).toBe(false);
  });

  it("forgets the return path of a tab on the sign-in page, which stays there", async () => {
    const tab = new FakeTab("/login");
    await tab.hear(signOutChanges());
    expect(tab.departures).toEqual([]);
    expect(tab.state.isLeaving).toBe(false);
    expect(tab.session.length).toBe(0);
    expect(tab.cancels.confirm(tab.edit)).toBe(false);
  });

  it.each([
    ["the removal of the mark of a sign-out", DRAFTS_CLEARED_KEY],
    ["the removal of a draft", DRAFT_KEY],
    ["a storage cleared as a whole", null],
  ])("does nothing for %s", async (_case, key) => {
    const tab = new FakeTab(PATH);
    await tab.hear([{ key, newValue: null }]);
    expect(tab.departures).toEqual([]);
    expect(tab.session.length).toBe(1);
    expect(tab.cancels.confirm(tab.edit)).toBe(true);
  });
});
