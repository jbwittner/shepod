import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentTurns.abandon", () => {
  it("asks the agent to stop the turn, then forgets it although the agent ignores the stop", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const { turnId } = turn;
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.abandon("demo", turnId);
    expect(connection.send).toHaveBeenLastCalledWith({ type: "turn_stop", turnId });
    const isAnswered = turns.answer("demo", {
      type: "question_answer",
      turnId,
      questionId: randomUUID(),
      reply: { kind: "message", text: "Too late" },
    });
    expect(isAnswered).toBe(false);
    const event = { kind: "text_delta", text: "late" } as const;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event });
    expect(connection.send).toHaveBeenLastCalledWith({ type: "turn_ack", turnId, sequence: 1 });
    turns.disconnect("demo", connection, true);
    expect(listener.onEvent).not.toHaveBeenCalled();
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("forgets the turn even when the stop cannot be sent", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    let isOpen = true;
    const { turns, connection } = turnsUnderTest({
      send: () => {
        if (!isOpen) {
          throw new Error("socket not open");
        }
      },
    });
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    isOpen = false;
    turns.abandon("demo", turn.turnId);
    turns.disconnect("demo", connection, true);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("acknowledges what it received: the agent may wait for it to send the end of the turn", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const { turnId } = turn;
    turns.start("demo", turn, spyListener());
    const event = { kind: "context_lost" } as const;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event });
    turns.receive(connection, { type: "turn_event", turnId, sequence: 2, event });
    turns.abandon("demo", turnId);
    expect(vi.mocked(connection.send).mock.calls.slice(1)).toEqual([
      [{ type: "turn_stop", turnId }],
      [{ type: "turn_ack", turnId, sequence: 2 }],
    ]);
  });

  it("has the agent stop, once it is back, a turn abandoned while it was away", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    turns.disconnect("demo", connection, false);
    turns.abandon("demo", turn.turnId);
    expect(turns.resumable("demo", [turn.turnId])).toEqual([]);
    turns.onModuleDestroy();
  });
});
