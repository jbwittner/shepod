import { ATTACHMENT_SIZE_MAX } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { attachmentsProblem } from "../../src/lib/attachments.ts";
import { attachmentOf } from "../helpers.ts";

describe("attachmentsProblem", () => {
  it("accepts ten files, and 25 MB in all", () => {
    expect(attachmentsProblem([])).toBeUndefined();
    const files = Array.from({ length: 10 }, () => attachmentOf());
    expect(attachmentsProblem(files)).toBeUndefined();
    const half = { size: ATTACHMENT_SIZE_MAX / 2 };
    const large = Array.from({ length: 5 }, () => attachmentOf(half));
    expect(attachmentsProblem(large)).toBeUndefined();
  });

  it("says what is too much, as after a message taken back", () => {
    const files = Array.from({ length: 11 }, () => attachmentOf());
    expect(attachmentsProblem(files)).toBe("A message takes 10 files at most.");
    const large = Array.from({ length: 3 }, () => attachmentOf({ size: ATTACHMENT_SIZE_MAX }));
    expect(attachmentsProblem(large)).toBe("The files of a message take 25 MB at most in all.");
  });
});
