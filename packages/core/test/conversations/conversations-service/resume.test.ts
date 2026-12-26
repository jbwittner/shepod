import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StoredQuestion } from "../../../src/conversations/conversation-store.ts";
import {
  followed,
  InMemoryConversationStore,
  newConversation,
  questionOf,
  type ServiceUnderTest,
  serviceUnderTest,
  settle,
} from "../../helpers.ts";

/** How long a message waits for its agent. */
const WAIT_TIMEOUT_MS = 15 * 60_000;

let store: InMemoryConversationStore;
let tested: ServiceUnderTest | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  store = new InMemoryConversationStore();
});

afterEach(() => {
  tested?.service.close();
  tested = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Stores a conversation whose turn runs since a former core, after this number of events. */
async function runningTurn(lastSequence: number): Promise<{ id: string; turnId: string }> {
  const input = newConversation();
  await store.create(input);
  await store.startNextTurn(input.id);
  if (lastSequence > 0) {
    await store.append(input.id, input.turnId, { kind: "text_delta", text: "Hel" }, lastSequence);
  }
  return { id: input.id, turnId: input.turnId };
}

/** Starts a service on the store, as a core that restarts. */
function restart(): ServiceUnderTest {
  tested = serviceUnderTest(store);
  return tested;
}

describe("ConversationsService.resume", () => {
  it("goes on with the running turn, without a hole nor a double, then with the queue", async () => {
    const { id, turnId } = await runningTurn(3);
    await store.addTurn(id, randomUUID(), "Two");
    const { gateway, events } = restart();
    const received = followed(events, id);
    expect(gateway.isOpen).toBe(true);
    const turn = { turnId, lastSequence: 3, isStopRequested: false };
    expect(gateway.followed).toMatchObject([{ agent: "demo", turn }]);
    const listener = gateway.followed[0]?.listener;
    listener?.onEvent({ kind: "text_delta", text: "lo" });
    listener?.onEvent({ kind: "completed" });
    await settle();
    expect(received).toMatchObject([
      { number: 5, kind: "text", text: "lo" },
      { number: 6, kind: "turn_completed" },
      { number: 7, kind: "turn_started" },
    ]);
    expect(gateway.acknowledged.map(({ sequence }) => sequence)).toEqual([4, 5]);
    expect(gateway.turnAt(0).turn).toMatchObject({ text: "Two", hasHistory: true });
  });

  it("follows the turns before it lets the agents in", async () => {
    await runningTurn(0);
    store.isOpen = false;
    const { gateway } = restart();
    expect(gateway.isOpen).toBe(false);
    const open = vi.spyOn(gateway, "open").mockImplementation(() => {
      expect(gateway.followed).toHaveLength(1);
    });
    store.open();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("lets the user answer the question that was open", async () => {
    const { id, turnId } = await runningTurn(1);
    const question: StoredQuestion = { questionId: randomUUID(), questions: [questionOf()] };
    await store.append(id, turnId, { kind: "question_asked", ...question }, 2);
    const { service, gateway } = restart();
    expect(await service.find(id)).toMatchObject({ state: "waiting" });
    const { questionId } = question;
    const reply = { kind: "choices" as const, choices: [[1]] };
    const answered = service.answer(id, { turnId, questionId, reply });
    expect(gateway.answers).toHaveLength(1);
    gateway.followed[0]?.listener.onEvent({
      kind: "question_closed",
      questionId,
      outcome: "answered",
    });
    await expect(answered).resolves.toBeUndefined();
  });

  it("gives the stop that was asked, and lets the user stop a turn", async () => {
    const stopped = await runningTurn(1);
    await store.requestStop(stopped.id, stopped.turnId);
    const running = await runningTurn(1);
    const { service, gateway } = restart();
    expect(gateway.followed.map(({ turn }) => turn.isStopRequested)).toEqual([true, false]);
    await service.stop(running.id, running.turnId);
    expect(gateway.stops).toEqual([{ agent: "demo", turnId: running.turnId }]);
  });

  it("fails the turn and the queue when the agent does not come back with it", async () => {
    const { id } = await runningTurn(1);
    await store.addTurn(id, randomUUID(), "Two");
    const { gateway } = restart();
    gateway.followed[0]?.listener.onLost("The agent restarted, turn lost.");
    await settle();
    const lost = { kind: "turn_failed", message: "The agent restarted, turn lost." };
    expect(store.storedEvents(id).slice(4)).toMatchObject([lost, lost]);
    expect(gateway.given).toEqual([]);
  });

  it("starts the messages that waited alone once their agent is there, or fails them", async () => {
    const first = newConversation();
    const second = newConversation({ agent: "away" });
    await store.create(first);
    await store.create(second);
    const next = restart();
    next.gateway.waiting = "offline";
    await settle();
    next.gateway.waiting = undefined;
    next.gateway.change("demo");
    await settle();
    expect(next.gateway.given.map(({ agent }) => agent)).toEqual(["demo"]);
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS);
    expect(store.storedEvents(second.id).at(-1)).toMatchObject({
      kind: "turn_failed",
      message: "offline",
    });
  });
});
