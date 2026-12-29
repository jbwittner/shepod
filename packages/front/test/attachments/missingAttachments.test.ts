import { describe, expect, it } from "vitest";

import { missingAttachments } from "../../src/lib/attachments.ts";
import { answering, answeringInTurn, attachmentOf, unreachable } from "../helpers.ts";

describe("missingAttachments", () => {
  it("names the files that the core no longer has, without reading the others", async () => {
    const [kept, gone] = [attachmentOf(), attachmentOf()];
    const core = answeringInTurn([{ status: 200 }, { status: 404 }]);
    expect(await missingAttachments([kept, gone], core.fetcher)).toEqual([gone.id]);
    expect(core.sent.map((request) => request.method)).toEqual(["HEAD", "HEAD"]);
  });

  it("says nothing of a file when the core does not answer about it", async () => {
    const files = [attachmentOf()];
    expect(await missingAttachments(files, unreachable())).toEqual([]);
    expect(await missingAttachments(files, answering(503).fetcher)).toEqual([]);
  });
});
