import { describe, expect, it } from "vitest";

import { CodexEvents } from "../../../src/drivers/codex-events.ts";
import {
  CODEX_TURN,
  codexNaming,
  codexParams,
  codexTurnOf,
  codexUsage,
  followedEvents,
} from "../../helpers.ts";

const USAGE = "thread/tokenUsage/updated";
const MESSAGE = { item: { type: "agentMessage", id: "one", text: "Done" } };

describe("CodexEvents.isStepLimitReached", () => {
  it("is true once the turn took its last step with a tool", () => {
    const events = followedEvents([], 2);
    events.receive(USAGE, codexUsage(10));
    expect(events.isStepLimitReached).toBe(false);
    events.receive(USAGE, codexUsage(20));
    expect(events.isStepLimitReached).toBe(true);
  });

  it("is false after an answer in the last step, until another step starts", () => {
    const events = followedEvents([], 1);
    events.receive("item/started", codexParams(MESSAGE));
    events.receive("item/completed", codexParams(MESSAGE));
    events.receive(USAGE, codexUsage(10));
    expect(events.isStepLimitReached).toBe(false);
    events.receive("item/started", codexParams({ item: { type: "commandExecution", id: "two" } }));
    expect(events.isStepLimitReached).toBe(true);
  });

  it("counts what came before the turn was known, but not the steps of another turn", () => {
    const events = new CodexEvents(() => [], 1);
    events.receive(USAGE, { ...codexUsage(5), turnId: "former" });
    events.begin(CODEX_TURN);
    expect(events.isStepLimitReached).toBe(false);

    const lateEvents = new CodexEvents(() => [], 1);
    lateEvents.receive(USAGE, codexUsage(5));
    lateEvents.begin(CODEX_TURN);
    expect(lateEvents.isStepLimitReached).toBe(true);
  });

  it("counts the steps of a sub-agent during its turn, and not those of another thread", () => {
    const events = followedEvents([], 2);
    const child = { threadId: "child", turnId: "turn-c" };
    events.receive("turn/started", codexTurnOf("stranger", "turn-s"));
    events.receive(USAGE, { ...codexUsage(5), threadId: "stranger", turnId: "turn-s" });
    events.receive("item/started", codexNaming(CODEX_TURN.threadId, "child", "/root/review"));
    events.receive(USAGE, { ...codexUsage(5), threadId: "child", turnId: "former" });
    events.receive("turn/started", codexTurnOf("child", "turn-c"));
    events.receive(USAGE, { ...codexUsage(5), ...child });
    expect(events.isStepLimitReached).toBe(false);
    events.receive(USAGE, { ...codexUsage(9), ...child });
    expect(events.isStepLimitReached).toBe(true);
  });

  it("does not take the news that a sub-agent has ended for a step of the agent", () => {
    const events = followedEvents([], 1);
    const answer = codexParams({ item: { type: "agentMessage", id: "a", text: "Done" } });
    events.receive("item/started", answer);
    events.receive("item/completed", answer);
    const news = {
      ...codexNaming(CODEX_TURN.threadId, "child", "/root/review", "completed"),
      turnId: CODEX_TURN.turnId,
    };
    events.receive("item/started", news);
    events.receive("item/completed", news);
    events.receive(USAGE, codexUsage(5));
    events.receive("item/started", news);
    expect(events.isStepLimitReached).toBe(false);
  });

  it("stays false without a limit", () => {
    const events = followedEvents();
    for (const total of [1, 2, 3]) {
      events.receive(USAGE, codexUsage(total));
    }
    expect(events.isStepLimitReached).toBe(false);
  });
});
