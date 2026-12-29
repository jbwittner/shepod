import { describe, expect, it } from "vitest";

import { namedFiles } from "../../src/lib/attachments.ts";

describe("namedFiles", () => {
  it("gives each file its own name", () => {
    const file = new File(["a"], "server.log");
    expect(namedFiles([file])).toEqual([{ name: "server.log", file }]);
    expect(namedFiles(null)).toEqual([]);
  });
});
