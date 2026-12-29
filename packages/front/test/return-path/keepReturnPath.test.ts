import { describe, expect, it } from "vitest";

import { keepReturnPath } from "../../src/lib/return-path.ts";
import { CONVERSATION_ID, FakeStorage } from "../helpers.ts";

const KEY = "shepod.return-path";

describe("keepReturnPath", () => {
  it("keeps the path of the page that is left", () => {
    const storage = new FakeStorage();
    keepReturnPath(storage, `/conversations/${CONVERSATION_ID}`);
    expect(storage.getItem(KEY)).toBe(`/conversations/${CONVERSATION_ID}`);
  });

  it("replaces an older path, even with that of the home page", () => {
    const storage = new FakeStorage();
    keepReturnPath(storage, `/conversations/${CONVERSATION_ID}`);
    keepReturnPath(storage, "/");
    expect(storage.getItem(KEY)).toBe("/");
  });

  it("never keeps the sign-in page: a late call does not lose the page that was left", () => {
    const storage = new FakeStorage();
    keepReturnPath(storage, `/conversations/${CONVERSATION_ID}`);
    keepReturnPath(storage, "/login");
    expect(storage.getItem(KEY)).toBe(`/conversations/${CONVERSATION_ID}`);
  });

  it("ignores a storage that throws", () => {
    const storage = new FakeStorage();
    storage.isBlocked = true;
    expect(() => {
      keepReturnPath(storage, "/");
    }).not.toThrow();
  });
});
