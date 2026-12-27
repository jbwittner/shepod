import { describe, expect, it } from "vitest";

import { readChanges } from "../../src/lib/changes.ts";
import {
  answering,
  CHANGES,
  CHANGES_PATH,
  CONVERSATION_ID,
  OFFLINE_REFUSAL,
  unreachable,
} from "../helpers.ts";

describe("readChanges", () => {
  it("gives what the core answers", async () => {
    const core = answering(200, CHANGES);
    expect(await readChanges(CONVERSATION_ID, core.fetcher)).toEqual({ ok: true, value: CHANGES });
    expect(core.sent).toEqual([{ path: CHANGES_PATH, method: "GET", body: undefined }]);
  });

  it("gives the reason of a refusal", async () => {
    const result = await readChanges(CONVERSATION_ID, answering(409, OFFLINE_REFUSAL).fetcher);
    expect(result).toEqual({ ok: false, message: OFFLINE_REFUSAL.message });
  });

  it("tells an unreachable core from an answer that this page does not understand", async () => {
    const lost = await readChanges(CONVERSATION_ID, unreachable());
    expect(lost).toMatchObject({
      ok: false,
      message: expect.stringContaining("be reached") as string,
    });
    const wrong = await readChanges(CONVERSATION_ID, answering(200, { files: [] }).fetcher);
    expect(wrong).toMatchObject({
      ok: false,
      message: expect.stringContaining("Reload") as string,
    });
  });
});
