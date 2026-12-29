import { describe, expect, it } from "vitest";

import { isUploading, type Upload } from "../../src/lib/attachment-uploads.ts";

const REFUSED: Upload = { key: 1, name: "a.log", size: 7, state: "refused", problem: "Too large." };

describe("isUploading", () => {
  it("is true until each file is taken or refused", () => {
    expect(isUploading([])).toBe(false);
    expect(isUploading([REFUSED])).toBe(false);
    expect(isUploading([REFUSED, { key: 2, name: "b.log", size: 7, state: "waiting" }])).toBe(true);
    expect(isUploading([{ key: 2, name: "b.log", size: 7, state: "sending" }])).toBe(true);
  });
});
