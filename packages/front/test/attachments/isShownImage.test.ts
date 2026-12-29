import { describe, expect, it } from "vitest";

import { isShownImage } from "../../src/lib/attachments.ts";
import { attachmentOf } from "../helpers.ts";

describe("isShownImage", () => {
  it("is true for the types that the core serves as images", () => {
    expect(isShownImage(attachmentOf({ mediaType: "image/webp" }))).toBe(true);
    expect(isShownImage(attachmentOf({ name: "page.png" }))).toBe(false);
  });
});
