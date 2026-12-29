import { afterEach, describe, expect, it, vi } from "vitest";

import { deletionsUnderTest, fakeConnection } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentDeletions.sendPending", () => {
  it("asks this agent to delete its own conversations, again until it confirms", async () => {
    const { deletions, connection, registry, deleteOne } = deletionsUnderTest();
    const other = fakeConnection("i2");
    registry.accept("away", other);
    const ids = [await deleteOne(), await deleteOne()];
    await deleteOne("away");
    await deletions.sendPending("demo");
    const messages = ids.map((conversationId) => [{ type: "conversation_delete", conversationId }]);
    expect(vi.mocked(connection.send).mock.calls).toEqual(messages);
    await deletions.sendPending("demo");
    expect(connection.send).toHaveBeenCalledTimes(4);
    expect(other.send).not.toHaveBeenCalled();
  });

  it("asks every agent that is online when none is named", async () => {
    const { deletions, connection, registry, deleteOne } = deletionsUnderTest();
    const other = fakeConnection("i2");
    registry.accept("away", other);
    await deleteOne();
    await deleteOne("away");
    await deletions.sendPending();
    expect(connection.send).toHaveBeenCalledOnce();
    expect(other.send).toHaveBeenCalledOnce();
  });

  it("sends nothing to an agent of the previous version, nor to one that is offline", async () => {
    const { deletions, connection, store, deleteOne } = deletionsUnderTest({ protocolVersion: 11 });
    await deleteOne();
    await deleteOne("away");
    await deletions.sendPending();
    expect(connection.send).not.toHaveBeenCalled();
    expect(await store.pendingDeletions()).toHaveLength(2);
  });

  it("never rejects: neither without the store, nor when the socket is closing", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const send = vi.fn(() => {
      throw new Error("socket not open");
    });
    const { deletions, store, deleteOne } = deletionsUnderTest({ send });
    await deleteOne();
    await deletions.sendPending("demo");
    expect(send).toHaveBeenCalledOnce();
    store.failure = "before";
    await deletions.sendPending("demo");
    expect(send).toHaveBeenCalledOnce();
  });
});
