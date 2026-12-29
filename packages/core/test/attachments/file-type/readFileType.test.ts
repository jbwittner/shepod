import { describe, expect, it } from "vitest";

import { readFileType } from "../../../src/attachments/file-type.ts";
import { gifOf, jpegOf, pngOf, webpOf } from "../../helpers.ts";

describe("readFileType", () => {
  it("recognizes the images that a page may show, with their dimensions", () => {
    expect(readFileType(pngOf(640, 400))).toEqual({
      mediaType: "image/png",
      width: 640,
      height: 400,
    });
    expect(readFileType(jpegOf(1280, 720))).toEqual({
      mediaType: "image/jpeg",
      width: 1280,
      height: 720,
    });
    expect(readFileType(gifOf(300, 200))).toEqual({
      mediaType: "image/gif",
      width: 300,
      height: 200,
    });
  });

  it.each(["VP8 ", "VP8L", "VP8X"] as const)(
    "reads the dimensions of a WebP of kind %s",
    (kind) => {
      expect(readFileType(webpOf(kind, 5000, 257))).toEqual({
        mediaType: "image/webp",
        width: 5000,
        height: 257,
      });
    },
  );

  it("skips what a JPEG holds before its dimensions, such as a thumbnail", () => {
    // The thumbnail's own dimensions must not be taken for those of the image.
    const image = jpegOf(1280, 720, [jpegOf(160, 90)]);
    expect(readFileType(image)).toMatchObject({ width: 1280, height: 720 });
  });

  it("gives no dimensions when the header is cut at any byte, and never fails", () => {
    const images = [
      { image: pngOf(640, 400), header: 24 },
      { image: jpegOf(640, 400), header: 11 },
      { image: gifOf(640, 400), header: 10 },
      { image: webpOf("VP8 ", 640, 400), header: 30 },
      { image: webpOf("VP8L", 640, 400), header: 25 },
      { image: webpOf("VP8X", 640, 400), header: 30 },
    ];
    for (const { image, header } of images) {
      expect(readFileType(image.subarray(0, header)).width).toBe(640);
      for (let length = 0; length < header; length += 1) {
        expect(Object.keys(readFileType(image.subarray(0, length)))).toEqual(["mediaType"]);
      }
    }
  });

  it("gives no dimensions for an image that announces a side of 0 or more than PNG allows", () => {
    expect(readFileType(pngOf(0, 400))).toEqual({ mediaType: "image/png" });
    expect(readFileType(pngOf(2 ** 31, 400))).toEqual({ mediaType: "image/png" });
  });

  it("gives no dimensions for a JPEG without them, however long it is", () => {
    const start = Buffer.from([0xff, 0xd8, 0xff]);
    expect(readFileType(Buffer.concat([start, Buffer.alloc(1_000_000)]))).toEqual({
      mediaType: "image/jpeg",
    });
    expect(readFileType(Buffer.concat([start, Buffer.alloc(1_000_000, 0xff)]))).toEqual({
      mediaType: "image/jpeg",
    });
  });

  it.each([
    ["an HTML page", "<!doctype html><script>alert(1)</script>"],
    ["an SVG", '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'],
    ["a PDF", "%PDF-1.7"],
    ["another RIFF file", "RIFF\0\0\0\0WAVEfmt "],
    ["an empty file", ""],
  ])("gives the type of %s as any other file", (_name, content) => {
    expect(readFileType(Buffer.from(content))).toEqual({ mediaType: "application/octet-stream" });
  });
});
