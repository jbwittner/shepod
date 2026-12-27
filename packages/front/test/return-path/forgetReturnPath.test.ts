import { describe, expect, it } from "vitest";

import { forgetReturnPath } from "../../src/lib/return-path.ts";
import { FakeStorage } from "../helpers.ts";

const KEY = "shepod.return-path";

describe("forgetReturnPath", () => {
  it("removes the path, and nothing else", () => {
    const storage = new FakeStorage();
    storage.setItem(KEY, "/configuration");
    storage.setItem("shepod.theme", "light");
    forgetReturnPath(storage);
    expect([...storage.entries.keys()]).toEqual(["shepod.theme"]);
  });

  it("ignores a storage that throws", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(() => {
      forgetReturnPath(storage);
    }).not.toThrow();
  });
});
