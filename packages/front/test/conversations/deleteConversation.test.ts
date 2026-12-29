import { describe, expect, it } from "vitest";

import { deleteConversation } from "../../src/lib/conversations.ts";
import { answering, CONVERSATION_ID, DELETION_PATH, unreachable } from "../helpers.ts";

const NOT_DELETED = "The core could not delete this conversation. Try again in a moment.";

describe("deleteConversation", () => {
  it("is done on a 204, and on a 404: another tab deleted it", async () => {
    for (const status of [204, 404]) {
      const core = answering(status);
      const result = await deleteConversation(CONVERSATION_ID, core.fetcher);
      expect(result).toEqual({ ok: true, value: undefined });
      expect(core.sent).toEqual([{ path: DELETION_PATH, method: "DELETE", body: undefined }]);
    }
  });

  it.each([
    [401, "Your session has ended. Sign in again."],
    [500, NOT_DELETED],
    [502, "The core cannot be reached. Try again in a moment."],
    [
      503,
      "The database is unavailable. The conversation may have been deleted: check before trying again.",
    ],
  ])("says why after a %i", async (status, message) => {
    const { fetcher } = answering(status);
    expect(await deleteConversation(CONVERSATION_ID, fetcher)).toEqual({ ok: false, message });
  });

  it("says that the core cannot be reached", async () => {
    expect(await deleteConversation(CONVERSATION_ID, unreachable())).toEqual({
      ok: false,
      message: "The core cannot be reached. Try again in a moment.",
    });
  });
});
