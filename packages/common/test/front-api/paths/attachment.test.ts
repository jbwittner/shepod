import { describe, expect, it } from "vitest";

import { AttachmentPath } from "../../../src/index.ts";

describe("AttachmentPath.attachment", () => {
  it("builds the path from the file's identifier", () => {
    expect(AttachmentPath.attachment("42")).toBe("/api/attachments/42");
  });

  it("builds the route pattern from a parameter name", () => {
    expect(AttachmentPath.attachment(":id")).toBe("/api/attachments/:id");
  });
});
