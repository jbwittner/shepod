import { describe, expect, it } from "vitest";

import { KnownContents } from "../../../src/core-connection/known-contents.ts";
import { digestOf, sentTurn } from "../../helpers.ts";

/** A file with this text. */
function fileOf(text: string): {
  path: string;
  isExecutable: boolean;
  digest: string;
  content: string;
} {
  const content = Buffer.from(text).toString("base64");
  return { path: `skills/${text}/SKILL.md`, isExecutable: false, digest: digestOf(text), content };
}

describe("KnownContents.digests", () => {
  it("is empty before the first configuration", () => {
    expect(new KnownContents().digests).toEqual([]);
  });

  it("names the contents of the last configuration only, so that the memory stays bounded", () => {
    const known = new KnownContents();
    known.complete(sentTurn(fileOf("a"), fileOf("b")));
    known.complete(sentTurn(fileOf("b"), fileOf("c")));

    expect(known.digests).toEqual([digestOf("b"), digestOf("c")]);
  });
});
