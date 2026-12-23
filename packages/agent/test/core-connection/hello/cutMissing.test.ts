import { describe, expect, it } from "vitest";

import { cutMissing } from "../../../src/core-connection/hello.ts";

describe("cutMissing", () => {
  it("cuts the items that the contract would refuse, and leaves the others", () => {
    expect(cutMissing(["variable A", "a".repeat(200)])).toEqual(["variable A", "a".repeat(128)]);
  });
});
