import { describe, expect, it } from "vitest";

import { saveDraft } from "../../src/lib/draft-store.ts";
import { keepReturnPath } from "../../src/lib/return-path.ts";
import { leaveBrowserClean } from "../../src/lib/sign-out.ts";
import { CONVERSATION_ID, DRAFT_KEY, FakeStorage, savedDraft } from "../helpers.ts";

/** The storages of a browser with a theme and a draft, and what a page writes in them when it is left. */
function browserOf(): { drafts: FakeStorage; session: FakeStorage; writeOnLeave: () => void } {
  const drafts = new FakeStorage();
  drafts.setItem("shepod.theme", "light");
  drafts.setItem("shepod.draft.new", savedDraft("Saved long before"));
  const session = new FakeStorage();
  const writeOnLeave = (): void => {
    keepReturnPath(session, `/conversations/${CONVERSATION_ID}`);
    saveDraft(drafts, CONVERSATION_ID, { text: "Typed just before" }, 1);
  };
  return { drafts, session, writeOnLeave };
}

describe("leaveBrowserClean", () => {
  it("leaves no draft nor return path, even written while the page is left, and keeps the theme", async () => {
    const { drafts, session, writeOnLeave } = browserOf();
    const leave = async (): Promise<void> => {
      await Promise.resolve();
      writeOnLeave();
    };
    await leaveBrowserClean({ leave, drafts, session });
    expect(drafts.changes.map((change) => change.key)).toContain(DRAFT_KEY);
    expect([...drafts.entries.keys()]).toEqual(["shepod.theme"]);
    expect(session.length).toBe(0);
  });

  it("clears both when the page cannot be left, and says why", async () => {
    const { drafts, session, writeOnLeave } = browserOf();
    const leave = (): Promise<void> => {
      writeOnLeave();
      return Promise.reject(new Error("navigation failed"));
    };
    await expect(leaveBrowserClean({ leave, drafts, session })).rejects.toThrow(
      "navigation failed",
    );
    expect([...drafts.entries.keys()]).toEqual(["shepod.theme"]);
    expect(session.length).toBe(0);
  });
});
