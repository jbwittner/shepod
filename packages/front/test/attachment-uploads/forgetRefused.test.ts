import { describe, expect, it, vi } from "vitest";

import { answeringInTurn, uploadsOf } from "../helpers.ts";

const FILE = { size: 7 } as Blob;

describe("AttachmentUploads.forgetRefused", () => {
  it("takes the refused files away once the message has left, not one on its way", async () => {
    const { uploads, page } = uploadsOf(answeringInTurn([{ status: 503 }]).fetcher);
    uploads.add([{ name: "a.log", file: FILE }]);
    await vi.waitFor(() => {
      expect(page.shown).toMatchObject([{ state: "refused" }]);
    });
    uploads.add([{ name: "b.log", file: FILE }]);
    uploads.forgetRefused();
    expect(page.shown).toMatchObject([{ name: "b.log", state: "sending" }]);
  });
});
