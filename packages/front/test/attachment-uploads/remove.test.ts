import { describe, expect, it } from "vitest";

import type { Fetcher } from "../../src/lib/session.ts";
import { answering, attachmentOf, uploadsOf } from "../helpers.ts";

const FILE = { size: 7 } as Blob;

describe("AttachmentUploads.remove", () => {
  it("cuts the upload in progress, says nothing of it, and goes on with the next file", async () => {
    const kept = attachmentOf({ name: "b.log" });
    let count = 0;
    const fetcher: Fetcher = (path, init) => {
      count += 1;
      let answer = answering(201, kept).fetcher(path, init);
      if (count === 1) {
        answer = new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      }
      return answer;
    };
    const { uploads, page, attached } = uploadsOf(fetcher);
    uploads.add([
      { name: "a.log", file: FILE },
      { name: "b.log", file: FILE },
    ]);
    uploads.remove(page.shown[0]?.key ?? -1);
    expect(page.shown.map((upload) => upload.name)).toEqual(["b.log"]);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(attached).toEqual([kept]);
    expect(page.shown).toEqual([]);
  });

  it("deletes a file that the core took all the same", async () => {
    const taken = attachmentOf();
    const core = answering(201, taken);
    const { uploads, page, attached } = uploadsOf(core.fetcher);
    uploads.add([{ name: "a.log", file: FILE }]);
    uploads.remove(page.shown[0]?.key ?? -1);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(attached).toEqual([]);
    expect(core.sent.at(-1)).toMatchObject({
      path: `/api/attachments/${taken.id}`,
      method: "DELETE",
    });
  });
});
