import { describe, expect, it } from "vitest";

import { namesOf } from "../../../src/changes/repository-files.ts";

describe("namesOf", () => {
  it("gives each name, one with a line break too, without the nested repositories", () => {
    const output = Buffer.from("a.ts\0b\nc.ts\0nested/\0");
    expect(namesOf(output)).toEqual(["a.ts", "b\nc.ts"]);
  });

  it("keeps each byte of a name that is not UTF-8", () => {
    const name = Buffer.from([0xff, 0x61]);
    const [found = ""] = namesOf(Buffer.concat([name, Buffer.from("\0")]));
    expect(Buffer.from(found, "latin1")).toEqual(name);
  });

  it("gives nothing for an empty list", () => {
    expect(namesOf(Buffer.alloc(0))).toEqual([]);
  });
});
