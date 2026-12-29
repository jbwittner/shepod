import { describe, expect, it } from "vitest";

import type { Upload } from "../../src/lib/attachment-uploads.ts";
import { attachmentOf, SlowCore, uploadsOf } from "../helpers.ts";

const PATH = "/api/attachments";

const FILE = { size: 7 } as Blob;

describe("AttachmentUploads.open", () => {
  it("goes on once the input has left the screen, and says which files came then", async () => {
    const core = new SlowCore();
    const { uploads, attached, unseen, leave } = uploadsOf(core.fetcher);
    uploads.add([
      { name: "a.log", file: FILE },
      { name: "b.log", file: FILE },
    ]);
    leave();
    const [first, second] = [attachmentOf(), attachmentOf()];
    await core.answer(PATH, first, "oldest", 201);
    await core.answer(PATH, second, "oldest", 201);
    expect(unseen).toEqual([first, second]);
    expect(attached).toEqual([]);
  });

  it("shows at once, to the input that opens again, the files on their way and those refused", async () => {
    const core = new SlowCore();
    const { uploads, unseen, leave } = uploadsOf(core.fetcher);
    uploads.add([
      { name: "a.log", file: FILE },
      { name: "b.log", file: FILE },
    ]);
    leave();
    await core.answer(PATH, undefined, "oldest", 503);
    let shown: Upload[] = [];
    const uploaded: string[] = [];
    uploads.open({
      attached: () => [],
      onChange: (next) => {
        shown = next;
      },
      onUploaded: (attachment) => {
        uploaded.push(attachment.id);
      },
    });
    // Late, as when the former input leaves after the new one came.
    leave();
    expect(shown).toMatchObject([
      { name: "a.log", state: "refused" },
      { name: "b.log", state: "sending" },
    ]);
    const second = attachmentOf();
    await core.answer(PATH, second, "oldest", 201);
    expect(uploaded).toEqual([second.id]);
    expect(unseen).toEqual([]);
  });
});
