import { describe, expect, it } from "vitest";

import { carriesFiles } from "../../src/lib/attachments.ts";

describe("carriesFiles", () => {
  it("is true for files dragged over the page, not for a text or a link", () => {
    expect(carriesFiles({ types: ["Files"] })).toBe(true);
    expect(carriesFiles({ types: ["text/plain", "text/uri-list"] })).toBe(false);
    expect(carriesFiles(null)).toBe(false);
  });
});
