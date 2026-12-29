import { describe, expect, it } from "vitest";

import { pastedFiles } from "../../src/lib/attachments.ts";

/** A clipboard with this text and these files. */
function clipboardOf(text: string, files: File[]): { files: File[]; getData: () => string } {
  return { files, getData: () => text };
}

describe("pastedFiles", () => {
  it("names a pasted image by its rank, since every screenshot has the same name", () => {
    const image = new File(["a"], "image.png");
    expect(pastedFiles(clipboardOf("", [image]), [])).toEqual([
      { name: "pasted-1.png", file: image },
    ]);
    const names = ["pasted-1.png", "server.log", "pasted-2.jpeg"];
    expect(pastedFiles(clipboardOf("", [image]), names)[0]?.name).toBe("pasted-3.png");
    const two = pastedFiles(clipboardOf("", [image, image]), []);
    expect(two.map((file) => file.name)).toEqual(["pasted-1.png", "pasted-2.png"]);
  });

  it("keeps the name of a file copied from a folder", () => {
    const file = new File(["a"], "server.log");
    expect(pastedFiles(clipboardOf("", [file]), [])).toEqual([{ name: "server.log", file }]);
  });

  it("gives no file when there is a text too, as from a spreadsheet", () => {
    expect(pastedFiles(clipboardOf("A1", [new File(["a"], "image.png")]), [])).toEqual([]);
  });
});
