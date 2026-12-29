import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deletionsUnderTest, settle } from "../../helpers.ts";

/** Between two requests to an agent that did not confirm a deletion. */
const RETRY_INTERVAL_MS = 10 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AgentDeletions.onModuleInit", () => {
  it("asks the agents again every 10 minutes, as long as they did not confirm", async () => {
    const { deletions, connection, deleteOne } = deletionsUnderTest();
    const conversationId = await deleteOne();
    deletions.onModuleInit();
    await settle();
    expect(connection.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * RETRY_INTERVAL_MS);
    expect(connection.send).toHaveBeenCalledTimes(2);
    await deletions.receive("demo", {
      type: "conversation_deleted",
      conversationId,
      result: "done",
    });
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    expect(connection.send).toHaveBeenCalledTimes(2);
    deletions.onModuleDestroy();
  });
});
