import { describe, expect, it } from "vitest";

import { attachmentFolder } from "../../../src/turns/attachment-folder.ts";

describe("attachmentFolder", () => {
  it("is beside the folder of the conversation, whose changes and commits do not see it", () => {
    expect(attachmentFolder("/home/node", "one")).toBe("/home/node/sessions/one--attachments");
  });
});
