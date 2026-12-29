import { afterEach, describe, expect, it, vi } from "vitest";

import { deletionsUnderTest } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentDeletions.receive", () => {
  it("forgets a deletion that its agent confirms", async () => {
    const { deletions, store, deleteOne } = deletionsUnderTest();
    const conversationId = await deleteOne();
    await deletions.receive("demo", {
      type: "conversation_deleted",
      conversationId,
      result: "done",
    });
    expect(await store.pendingDeletions()).toEqual([]);
  });

  it("keeps a deletion that another agent claims to have done", async () => {
    const { deletions, store, deleteOne } = deletionsUnderTest();
    const conversationId = await deleteOne();
    await deletions.receive("away", {
      type: "conversation_deleted",
      conversationId,
      result: "done",
    });
    expect(await store.pendingDeletions()).toHaveLength(1);
  });

  it("keeps and logs a deletion that failed, or whose end could not be stored", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { deletions, store, deleteOne } = deletionsUnderTest();
    const conversationId = await deleteOne();
    const answer = { type: "conversation_deleted", conversationId } as const;
    await deletions.receive("demo", { ...answer, result: "failed" });
    store.failure = "before";
    await deletions.receive("demo", { ...answer, result: "done" });
    expect(log).toHaveBeenCalledTimes(2);
    store.failure = "none";
    expect(await store.pendingDeletions()).toHaveLength(1);
  });
});
