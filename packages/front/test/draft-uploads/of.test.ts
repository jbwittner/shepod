import { describe, expect, it } from "vitest";

import { DraftUploads } from "../../src/lib/draft-uploads.ts";
import { attachmentOf, CONVERSATION_ID, SlowCore } from "../helpers.ts";

const FILE = { size: 7 } as Blob;

/** An input that shows nothing. */
const VIEW = { attached: () => [], onChange: () => {}, onUploaded: () => {} };

describe("DraftUploads.of", () => {
  it("gives the same uploads to each input of a draft", () => {
    const uploads = new DraftUploads(new SlowCore().fetcher, () => {});
    expect(uploads.of(CONVERSATION_ID)).toBe(uploads.of(CONVERSATION_ID));
    expect(uploads.of(CONVERSATION_ID)).not.toBe(uploads.of("new"));
  });

  it("names the draft of a file that comes once its input has left", async () => {
    const core = new SlowCore();
    const unseen: unknown[] = [];
    const uploads = new DraftUploads(core.fetcher, (id, file) => unseen.push([id, file]));
    const ofDraft = uploads.of(CONVERSATION_ID);
    const leave = ofDraft.open(VIEW);
    ofDraft.add([{ name: "a.log", file: FILE }]);
    leave();
    const attachment = attachmentOf();
    await core.answer("/api/attachments", attachment, "oldest", 201);
    expect(unseen).toEqual([[CONVERSATION_ID, attachment]]);
  });
});
