import { describe, expect, it } from "vitest";

import { repositoryName } from "../../src/lib/change-text.ts";

describe("repositoryName", () => {
  it("is its path, and says so for the folder of the conversation itself", () => {
    expect(repositoryName("shop/lib")).toBe("shop/lib");
    expect(repositoryName("")).toBe("The conversation's folder");
  });
});
