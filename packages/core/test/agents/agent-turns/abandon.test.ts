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
    turns.receive(connection, { type: "turn_event", turnId, event });
    turns.lose(connection);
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
    turns.lose(connection);
    expect(listener.onLost).not.toHaveBeenCalled();
  });
});
