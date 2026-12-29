import { ATTACHMENT_SIZE_MAX } from "@jbwittner/shepod-common";
import { describe, expect, it, vi } from "vitest";

import type { NamedFile } from "../../src/lib/attachments.ts";
import { answering, attachmentOf, SlowCore, unreachable, uploadsOf } from "../helpers.ts";

const PATH = "/api/attachments";

/** A file of this name and this size, which nothing reads. */
function fileOf(name: string, size = 7): NamedFile {
  return { name, file: { size } as Blob };
}

describe("AttachmentUploads.add", () => {
  it("sends the files one after the other, and gives each one to the message", async () => {
    const core = new SlowCore();
    const { uploads, page, attached } = uploadsOf(core.fetcher);
    uploads.add([fileOf("a.log"), fileOf("b.log")]);
    expect(page.shown).toMatchObject([
      { name: "a.log", size: 7, state: "sending" },
      { name: "b.log", size: 7, state: "waiting" },
    ]);
    const [first, second] = [attachmentOf({ name: "a.log" }), attachmentOf({ name: "b.log" })];
    await core.answer(PATH, first, "oldest", 201);
    expect(attached).toEqual([first]);
    expect(page.shown).toMatchObject([{ name: "b.log", state: "sending" }]);
    await core.answer(PATH, second, "oldest", 201);
    expect(attached).toEqual([first, second]);
    expect(page.shown).toEqual([]);
  });

  it("sends a file added while another one leaves, after it", async () => {
    const core = new SlowCore();
    const { uploads, attached } = uploadsOf(core.fetcher);
    uploads.add([fileOf("a.log")]);
    uploads.add([fileOf("b.log")]);
    await core.answer(PATH, attachmentOf({ name: "a.log" }), "oldest", 201);
    await core.answer(PATH, attachmentOf({ name: "b.log" }), "oldest", 201);
    expect(attached.map((file) => file.name)).toEqual(["a.log", "b.log"]);
  });

  it("shows why a file is refused, and goes on with the next one", async () => {
    const { uploads, page } = uploadsOf(unreachable());
    uploads.add([fileOf("a.log"), fileOf("b.log")]);
    await vi.waitFor(() => {
      expect(page.shown).toMatchObject([
        {
          name: "a.log",
          state: "refused",
          problem: expect.stringMatching(/cannot be read/) as string,
        },
        { name: "b.log", state: "refused" },
      ]);
    });
  });

  it("refuses without asking the core a file too large, and those beyond the limits", () => {
    const core = answering(201, attachmentOf());
    const large = Array.from({ length: 2 }, () => attachmentOf({ size: ATTACHMENT_SIZE_MAX }));
    const tooLarge = uploadsOf(core.fetcher, large);
    tooLarge.uploads.add([
      fileOf("video.mov", ATTACHMENT_SIZE_MAX + 1),
      fileOf("last.bin", ATTACHMENT_SIZE_MAX / 2 + 1),
    ]);
    expect(tooLarge.page.shown.map((upload) => upload.problem)).toEqual([
      "10 MB at most.",
      "The files of a message take 25 MB at most in all.",
    ]);
    const nine = Array.from({ length: 9 }, () => attachmentOf());
    const tooMany = uploadsOf(new SlowCore().fetcher, nine);
    tooMany.uploads.add([fileOf("tenth"), fileOf("eleventh")]);
    expect(tooMany.page.shown).toMatchObject([
      { name: "tenth", state: "sending" },
      { name: "eleventh", state: "refused", problem: "A message takes 10 files at most." },
    ]);
    expect(core.sent).toEqual([]);
  });
});
