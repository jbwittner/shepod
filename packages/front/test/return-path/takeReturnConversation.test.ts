import { describe, expect, it } from "vitest";

import { takeReturnConversation } from "../../src/lib/return-path.ts";
import { FakeStorage } from "../helpers.ts";

const KEY = "shepod.return-path";
const ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("takeReturnConversation", () => {
  it("gives the conversation that was left, once", () => {
    const storage = new FakeStorage();
    storage.setItem(KEY, `/conversations/${ID}`);
    expect(takeReturnConversation(storage)).toBe(ID);
    expect(takeReturnConversation(storage)).toBeUndefined();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it.each([
    "/",
    "/configuration",
    "//evil.example",
    `//evil.example/conversations/${ID}`,
    `https://evil.example/conversations/${ID}`,
    "/conversations/not-a-uuid",
    `/conversations/${ID}/x`,
    `/conversations/${ID}\n`,
  ])("gives nothing for %j, and removes it", (path) => {
    const storage = new FakeStorage();
    storage.setItem(KEY, path);
    expect(takeReturnConversation(storage)).toBeUndefined();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("gives nothing when no path was kept", () => {
    expect(takeReturnConversation(new FakeStorage())).toBeUndefined();
  });

  it("gives nothing when the storage throws", () => {
    const storage = new FakeStorage();
    storage.setItem(KEY, `/conversations/${ID}`);
    storage.isBlocked = true;
    expect(takeReturnConversation(storage)).toBeUndefined();
  });

  it("gives nothing when the path cannot be removed, since it would be used again", () => {
    const storage: Pick<Storage, "getItem" | "removeItem"> = {
      getItem: () => `/conversations/${ID}`,
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(takeReturnConversation(storage)).toBeUndefined();
  });
});
