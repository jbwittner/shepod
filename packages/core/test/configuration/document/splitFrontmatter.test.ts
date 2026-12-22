import { describe, expect, it } from "vitest";

import { splitFrontmatter } from "../../../src/configuration/document.ts";

describe("splitFrontmatter", () => {
  it.each(["\n", "\r\n"])("separates the header from the body, with lines ended by %j", (end) => {
    const text = ["---", "name: a", "description: b", "---", "Body", "---", ""].join(end);

    expect(splitFrontmatter(text)).toEqual({
      header: ["name: a", "description: b"].join(end),
      body: ["Body", "---", ""].join(end),
    });
  });

  it("accepts an empty header and an empty body", () => {
    expect(splitFrontmatter("---\n---")).toEqual({ header: "", body: "" });
  });

  it.each(["Body only", "\n---\nname: a\n---\n", "---\nname: a\n", "--- \nname"])(
    "finds no header in %j",
    (text) => {
      expect(splitFrontmatter(text)).toEqual({ header: undefined, body: text });
    },
  );
});
