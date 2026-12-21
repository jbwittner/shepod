import { describe, expect, it } from "vitest";

import { readTheme } from "../../src/lib/theme.ts";

/** A storage holding this value under the theme's key, or nothing. */
function storageWith(value: string | null): Pick<Storage, "getItem"> {
  return { getItem: (key) => (key === "shepod.theme" ? value : null) };
}

describe("readTheme", () => {
  it("returns the saved theme", () => {
    expect(readTheme(storageWith("light"))).toBe("light");
    expect(readTheme(storageWith("system"))).toBe("system");
    expect(readTheme(storageWith("dark"))).toBe("dark");
  });

  it("is dark when nothing was saved, as in the design", () => {
    expect(readTheme(storageWith(null))).toBe("dark");
  });

  it("is dark when the saved value is not a theme", () => {
    expect(readTheme(storageWith("purple"))).toBe("dark");
  });

  it("is dark when the storage cannot be read", () => {
    const blocked: Pick<Storage, "getItem"> = {
      getItem: () => {
        throw new Error("storage disabled");
      },
    };
    expect(readTheme(blocked)).toBe("dark");
  });
});
