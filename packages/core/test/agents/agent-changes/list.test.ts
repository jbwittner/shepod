import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { changesUnderTest, fakeConnection, NO_CHANGES } from "../../helpers.ts";

const CONVERSATION = randomUUID();

afterEach(() => {
  vi.useRealTimers();
});

describe("AgentChanges.list", () => {
  it("asks the agent, and gives its answer", async () => {
    const { changes, connection, lastRequest } = changesUnderTest();
    const listed = changes.list("demo", CONVERSATION);
    const { requestId, ...request } = lastRequest();
    expect(request).toEqual({ type: "changes_request", conversationId: CONVERSATION });
    const result = { kind: "list", ...NO_CHANGES } as const;
    changes.receive(connection, { type: "changes_answer", requestId, result });
    expect(await listed).toEqual(NO_CHANGES);
  });

  it("asks nothing of an agent that is offline, or too old to understand", async () => {
    const { changes, connection, registry } = changesUnderTest({ protocolVersion: 8 });
    await expect(changes.list("demo", CONVERSATION)).rejects.toMatchObject({
      reason: { code: "agent_needs_update" },
    });
    registry.release("demo", connection);
    await expect(changes.list("demo", CONVERSATION)).rejects.toMatchObject({
      reason: { code: "agent_offline" },
    });
    expect(connection.send).not.toHaveBeenCalled();
  });

  it("says that the agent is offline when its socket is already closing", async () => {
    const send = vi.fn(() => {
      throw new Error("socket not open");
    });
    const { changes } = changesUnderTest({ send });
    await expect(changes.list("demo", CONVERSATION)).rejects.toMatchObject({
      reason: { code: "agent_offline" },
    });
  });

  it("gives up on an agent that does not answer, and ignores its late answer", async () => {
    vi.useFakeTimers();
    const { changes, connection, lastRequest } = changesUnderTest();
    const refused = expect(changes.list("demo", CONVERSATION)).rejects.toMatchObject({
      reason: { code: "changes_unavailable" },
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await refused;
    const { requestId } = lastRequest();
    const result = { kind: "list", ...NO_CHANGES } as const;
    changes.receive(connection, { type: "changes_answer", requestId, result });
  });

  it.each(["not_found", "no_git", "too_long", "unreadable"] as const)(
    "refuses with words for the user when the agent answers %s",
    async (reason) => {
      const { changes, connection, lastRequest } = changesUnderTest();
      const listed = changes.list("demo", CONVERSATION);
      const { requestId } = lastRequest();
      const result = { kind: "failed", reason } as const;
      changes.receive(connection, { type: "changes_answer", requestId, result });
      await expect(listed).rejects.toMatchObject({
        reason: {
          code: "changes_unavailable",
          message: expect.stringMatching(/^[A-Z].+\.$/) as string,
        },
      });
    },
  );

  it("refuses an answer of another kind", async () => {
    const { changes, connection, lastRequest } = changesUnderTest();
    const listed = changes.list("demo", CONVERSATION);
    const { requestId } = lastRequest();
    const result = { kind: "diff", text: "", isCut: false } as const;
    changes.receive(connection, { type: "changes_answer", requestId, result });
    await expect(listed).rejects.toMatchObject({ reason: { code: "changes_unavailable" } });
  });

  it("waits for the connection that was asked, whatever another one answers", async () => {
    const { changes, connection, lastRequest } = changesUnderTest();
    const listed = changes.list("demo", CONVERSATION);
    const { requestId } = lastRequest();
    const wrong = { kind: "failed", reason: "no_git" } as const;
    changes.receive(fakeConnection("i2"), { type: "changes_answer", requestId, result: wrong });
    const result = { kind: "list", ...NO_CHANGES } as const;
    changes.receive(connection, { type: "changes_answer", requestId, result });
    expect(await listed).toEqual(NO_CHANGES);
  });
});
