import { describe, expect, it } from "vitest";

import { applyTheme } from "../../src/lib/theme.ts";

describe("applyTheme", () => {
  it("sets the theme on the root element, where the stylesheet reads it", () => {
    const root = { dataset: {} as DOMStringMap };
    applyTheme(root, "light");
    expect(root.dataset.theme).toBe("light");
  });
});
