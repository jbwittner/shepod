import { describe, expect, it } from "vitest";

import { DraftUploads } from "../../src/lib/draft-uploads.ts";
import { OpenInputs } from "../../src/lib/open-inputs.ts";
import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { forgetEditedTexts } from "../../src/lib/sign-out.ts";
import {
  attachmentOf,
  CONVERSATION_ID,
  draftUploadsOf,
  FakeStorage,
  SECOND_TURN,
  SlowCore,
} from "../helpers.ts";

describe("forgetEditedTexts", () => {
  it("leaves no text to give back, awaited or refused by the browser", () => {
    const storage = new FakeStorage();
    storage.isRefusing = true;
    const cancels = new PendingCancels();
    const inputs = new OpenInputs();
    const given: string[] = [];
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    inputs.giveBack(storage, CONVERSATION_ID, { text: "Old" }, false);
    forgetEditedTexts({ cancels, inputs, uploads: draftUploadsOf() });
    expect(cancels.confirm(edit)).toBe(false);
    inputs.open(CONVERSATION_ID, (message) => given.push(message.text));
    expect(given).toEqual([]);
  });

  it("puts no file on its way in a draft, which would be there after the sign-out", async () => {
    const core = new SlowCore();
    const unseen: string[] = [];
    const uploads = new DraftUploads(core.fetcher, (id) => unseen.push(id));
    uploads.of(CONVERSATION_ID).add([{ name: "a.log", file: { size: 7 } as Blob }]);
    forgetEditedTexts({ cancels: new PendingCancels(), inputs: new OpenInputs(), uploads });
    await core.answer("/api/attachments", attachmentOf(), "oldest", 201);
    expect(unseen).toEqual([]);
    expect(uploads.areRunning()).toBe(false);
  });
});
