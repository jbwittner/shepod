import { AttachmentSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { shownAttachment } from "../../../src/attachments/attachment-store.ts";
import { turnAttachment } from "../../helpers.ts";

describe("shownAttachment", () => {
  it("leaves the digest out, which the contract of the front end refuses", () => {
    const image = turnAttachment({ mediaType: "image/png", width: 640, height: 400 });
    expect(AttachmentSchema.parse(shownAttachment(image))).toEqual({
      id: image.id,
      name: "server.log",
      mediaType: "image/png",
      size: 7,
      width: 640,
      height: 400,
    });
  });

  it("names no dimensions when they are not known", () => {
    expect(Object.keys(shownAttachment(turnAttachment()))).toEqual([
      "id",
      "name",
      "mediaType",
      "size",
    ]);
  });
});
