import { describe, expect, it } from "vitest";

import { readFileDiff } from "../../src/lib/changes.ts";
import { answering, CHANGED_FILE, CONVERSATION_ID, DIFF_PATH, FILE_DIFF } from "../helpers.ts";

describe("readFileDiff", () => {
  it("asks for this file, and gives its diff", async () => {
    const core = answering(200, FILE_DIFF);
    const result = await readFileDiff(CONVERSATION_ID, CHANGED_FILE, core.fetcher);
    expect(result).toEqual({ ok: true, value: FILE_DIFF });
    expect(core.sent[0]?.path).toBe(DIFF_PATH);
  });
});
