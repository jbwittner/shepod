import { describe, expect, it } from "vitest";

import { readLoss } from "../../src/lib/changes.ts";
import { answering, CONVERSATION_ID, LOSS_PATH, NO_LOSS, OFFLINE_REFUSAL } from "../helpers.ts";

describe("readLoss", () => {
  it("gives what the core answers", async () => {
    const core = answering(200, NO_LOSS);
    expect(await readLoss(CONVERSATION_ID, core.fetcher)).toEqual({ ok: true, value: NO_LOSS });
    expect(core.sent).toEqual([{ path: LOSS_PATH, method: "GET", body: undefined }]);
  });

  it("gives the reason of a refusal", async () => {
    const result = await readLoss(CONVERSATION_ID, answering(409, OFFLINE_REFUSAL).fetcher);
    expect(result).toEqual({ ok: false, message: OFFLINE_REFUSAL.message });
  });
});
