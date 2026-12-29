import { describe, expect, it } from "vitest";

import { attachmentDownloadPath } from "../../../src/index.ts";

describe("attachmentDownloadPath", () => {
  it("names the file on the agents' port", () => {
    expect(attachmentDownloadPath("one")).toBe("/attachments/one");
  });
});
