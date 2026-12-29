import { describe, expect, it } from "vitest";

import { removeAttachment } from "../../src/lib/attachments.ts";
import { answering, unreachable } from "../helpers.ts";

describe("removeAttachment", () => {
  it("asks the core to delete the file", async () => {
    const core = answering(204);
    await removeAttachment("42", core.fetcher);
    expect(core.sent).toEqual([{ path: "/api/attachments/42", method: "DELETE", body: undefined }]);
  });

  it("never throws: the core deletes the file later anyway", async () => {
    await expect(removeAttachment("42", unreachable())).resolves.toBeUndefined();
  });
});
