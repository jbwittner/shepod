import { randomUUID } from "node:crypto";

import type { QuestionAnswer } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeConnection, spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** An answer to a question of this turn. */
function answerOf(turnId: string): QuestionAnswer {
  const reply = { kind: "message" as const, text: "Red" };
  return { type: "question_answer", turnId, questionId: randomUUID(), reply };
}

describe("AgentTurns.answer", () => {
  it("sends the answer to the connection that runs the turn", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    const answer = answerOf(turn.turnId);
    expect(turns.answer("demo", answer)).toBe(true);
    expect(connection.send).toHaveBeenLastCalledWith(answer);
  });

  it("sends nothing for a turn it does not know, or that has ended", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    expect(turns.answer("demo", answerOf(turn.turnId))).toBe(false);
    turns.start("demo", turn, spyListener());
    turns.receive(connection, {
      type: "turn_event",
      turnId: turn.turnId,
      sequence: 1,
      event: { kind: "completed" },
    });
    expect(turns.answer("demo", answerOf(turn.turnId))).toBe(false);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });

  it("sends nothing when the turn was given to another connection than the agent's", () => {
    const { registry, turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    const next = fakeConnection("i1");
    registry.accept("demo", next);
    expect(turns.answer("demo", answerOf(turn.turnId))).toBe(false);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
    expect(next.send).not.toHaveBeenCalled();
  });

  it("answers false, and logs no text of the user, when the answer cannot be sent", () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    let isOpen = true;
    const { turns } = turnsUnderTest({
      send: () => {
        if (!isOpen) {
          throw new Error("socket not open");
        }
      },
    });
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    isOpen = false;
    const answer = answerOf(turn.turnId);
    answer.reply = { kind: "message", text: "private words" };
    expect(turns.answer("demo", answer)).toBe(false);
    expect(logged).toHaveBeenCalledOnce();
    expect(JSON.stringify(logged.mock.calls)).not.toContain("private words");
  });
});
