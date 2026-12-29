import { describe, expect, it } from "vitest";

import { isShownImage } from "../../../src/turns/attachment-text.ts";
import { receivedImage } from "../../helpers.ts";

/** Bytes in a megabyte. */
const MEGABYTE = 1024 * 1024;

describe("isShownImage", () => {
  it.each(["image/png", "image/jpeg", "image/gif", "image/webp"] as const)("shows %s", (type) => {
    expect(isShownImage(receivedImage({ mediaType: type }))).toBe(true);
  });

  it("shows no other file", () => {
    expect(isShownImage(receivedImage({ mediaType: "application/octet-stream" }))).toBe(false);
  });

  it("shows an image of 5 MB and 3,000 px a side, and none larger", () => {
    expect(isShownImage(receivedImage({ size: 5 * MEGABYTE, width: 3000, height: 3000 }))).toBe(
      true,
    );
    expect(isShownImage(receivedImage({ size: 5 * MEGABYTE + 1 }))).toBe(false);
    expect(isShownImage(receivedImage({ width: 3001 }))).toBe(false);
    expect(isShownImage(receivedImage({ height: 3001 }))).toBe(false);
  });

  it("does not show an image whose dimensions are not known", () => {
    expect(isShownImage(receivedImage({ width: undefined, height: undefined }))).toBe(false);
  });
});
