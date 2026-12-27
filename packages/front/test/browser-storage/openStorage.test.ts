import { describe, expect, it } from "vitest";

import { openStorage } from "#lib/browser-storage.ts";

import { FakeStorage } from "../helpers.ts";

/** What a browser that blocks the storage does as soon as the page reads localStorage. */
function readBlocked(): Storage {
  throw new DOMException("The operation is insecure.", "SecurityError");
}

describe("openStorage", () => {
  it("gives the storage of the browser", () => {
    const storage = new FakeStorage();
    expect(openStorage(() => storage)).toBe(storage);
  });

  it("gives an empty storage that refuses every save when the browser blocks it", () => {
    const storage = openStorage(readBlocked);
    expect(storage.length).toBe(0);
    expect(storage.key(0)).toBeNull();
    expect(storage.getItem("shepod.theme")).toBeNull();
    expect(() => {
      storage.removeItem("shepod.theme");
    }).not.toThrow();
    expect(() => {
      storage.setItem("shepod.theme", "light");
    }).toThrow("blocked");
  });
});
