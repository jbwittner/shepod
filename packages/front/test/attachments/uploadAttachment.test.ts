import { describe, expect, it } from "vitest";

import { uploadAttachment } from "../../src/lib/attachments.ts";
import type { Fetcher } from "../../src/lib/session.ts";
import { answering, attachmentOf, unreachable } from "../helpers.ts";

const FILE = new Blob(["content"]);

/** Sends the file "a.log" with this fetch. */
function upload(fetcher: Fetcher): ReturnType<typeof uploadAttachment> {
  return uploadAttachment({ name: "a.log", file: FILE }, new AbortController().signal, fetcher);
}

describe("uploadAttachment", () => {
  it("posts the bytes, with the name in a header that is always ASCII", async () => {
    const attachment = attachmentOf();
    const sent: { path: string; init: RequestInit | undefined }[] = [];
    const { signal } = new AbortController();
    const fetcher: Fetcher = (path, init) => {
      sent.push({ path, init });
      return answering(201, attachment).fetcher(path, init);
    };
    const named = { name: "été 📷\ud83d.png", file: FILE };
    expect(await uploadAttachment(named, signal, fetcher)).toEqual({ ok: true, value: attachment });
    expect(sent).toEqual([
      {
        path: "/api/attachments",
        init: {
          method: "POST",
          headers: {
            "content-type": "application/octet-stream",
            "x-attachment-name": "%C3%A9t%C3%A9%20%F0%9F%93%B7%EF%BF%BD.png",
          },
          body: FILE,
          signal,
        },
      },
    ]);
  });

  it.each([
    [201, { unexpected: true }, /does not understand/],
    [400, undefined, /did not arrive whole.*2 minutes/],
    [403, undefined, /refused this file/],
    [401, undefined, /^Your session has ended\. Sign in again\.$/],
    [413, undefined, /too large.*proxy/],
    [502, undefined, /cannot be reached/],
    [503, undefined, /database is unavailable/],
  ])("says why after a %i with the body %o", async (status, body, expected) => {
    expect(await upload(answering(status, body).fetcher)).toEqual({
      ok: false,
      message: expect.stringMatching(expected) as string,
    });
  });

  it("never throws, when the core does not answer nor when the file cannot be read", async () => {
    expect(await upload(unreachable())).toEqual({
      ok: false,
      message: "This file cannot be read, or the core cannot be reached.",
    });
  });
});
