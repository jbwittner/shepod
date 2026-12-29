import { describe, expect, it } from "vitest";

import type { Fetcher } from "../../src/lib/session.ts";
import { uploadsOf } from "../helpers.ts";

const FILE = { size: 7 } as Blob;

describe("AttachmentUploads.close", () => {
  it("cuts what is on its way, and sends nothing more", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetcher: Fetcher = (_path, init) => {
      signals.push(init?.signal);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    };
    const { uploads, page } = uploadsOf(fetcher);
    uploads.add([
      { name: "a.log", file: FILE },
      { name: "b.log", file: FILE },
    ]);
    uploads.close();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
    expect(page.shown).toEqual([]);
  });
});
