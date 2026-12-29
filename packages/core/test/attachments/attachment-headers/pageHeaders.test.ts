import { describe, expect, it } from "vitest";

import { pageHeaders } from "../../../src/attachments/attachment-headers.ts";
import { turnAttachment } from "../../helpers.ts";

describe("pageHeaders", () => {
  it.each(["image/png", "image/jpeg", "image/gif", "image/webp"] as const)(
    "lets a page show an %s, which can run nothing",
    (mediaType) => {
      expect(pageHeaders(turnAttachment({ name: "a.png", mediaType, size: 12 }))).toEqual({
        "content-type": mediaType,
        "content-length": 12,
        "content-disposition": "inline; filename*=UTF-8''a.png",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
        "cross-origin-resource-policy": "same-origin",
        "cache-control": "private",
      });
    },
  );

  it("has any other file saved, whatever its name", () => {
    expect(pageHeaders(turnAttachment({ name: "page.html" }))).toMatchObject({
      "content-type": "application/octet-stream",
      "content-disposition": "attachment; filename*=UTF-8''page.html",
      "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
    });
  });

  it("writes any name as one ASCII value", () => {
    const { "content-disposition": disposition } = pageHeaders(
      turnAttachment({ name: "été (1)*'\";\n📷.log" }),
    );
    expect(disposition).toBe(
      "attachment; filename*=UTF-8''%C3%A9t%C3%A9%20%281%29%2A%27%22%3B%0A%F0%9F%93%B7.log",
    );
  });
});
