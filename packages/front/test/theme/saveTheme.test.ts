import { describe, expect, it } from "vitest";

import { saveTheme } from "../../src/lib/theme.ts";

describe("saveTheme", () => {
  it("keeps the theme under its key", () => {
    const saved = new Map<string, string>();
    saveTheme({ setItem: (key, value) => saved.set(key, value) }, "light");
    expect(saved.get("shepod.theme")).toBe("light");
  });

  it("ignores a storage that refuses to write: the theme still applies to this page", () => {
    const refusing: Pick<Storage, "setItem"> = {
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    expect(() => {
      saveTheme(refusing, "light");
    }).not.toThrow();
  });
});
