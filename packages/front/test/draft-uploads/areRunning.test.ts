import { describe, expect, it } from "vitest";

import { DraftUploads } from "../../src/lib/draft-uploads.ts";
import { attachmentOf, CONVERSATION_ID, SlowCore } from "../helpers.ts";

describe("DraftUploads.areRunning", () => {
  it("is true while a file of any draft is on its way, which a reload would lose", async () => {
    const core = new SlowCore();
    const uploads = new DraftUploads(core.fetcher, () => {});
    uploads.of("new");
    expect(uploads.areRunning()).toBe(false);
    uploads.of(CONVERSATION_ID).add([{ name: "a.log", file: { size: 7 } as Blob }]);
    expect(uploads.areRunning()).toBe(true);
    await core.answer("/api/attachments", attachmentOf(), "oldest", 201);
    expect(uploads.areRunning()).toBe(false);
  });
});
