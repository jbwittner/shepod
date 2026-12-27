import { randomUUID } from "node:crypto";

import type { AgentEvent } from "@jbwittner/shepod-common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { UnfinishedConversation } from "../../../src/conversations/conversation-store.ts";
import { TypeormConversationStore } from "../../../src/database/typeorm-conversation-store.ts";
import {
  newConversation,
  openStore,
  questionOf,
  type RunningStore,
  startDatabaseProxy,
  startStore,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

/** What another store tells of this conversation when it opens on the same database. */
async function reopened(id: string): Promise<UnfinishedConversation | undefined> {
  const next = new TypeormConversationStore(running.dataSource);
  let told: UnfinishedConversation[] = [];
  next.onOpen((unfinished) => {
    told = unfinished;
  });
  await next.open();
  return told.find((conversation) => conversation.id === id);
}

/** Creates a conversation whose turn runs and reported these events, numbered from 1. */
async function runningTurnWith(events: AgentEvent[]): Promise<{ id: string; turnId: string }> {
  const { id, turnId } = await running.store
    .create(newConversation())
    .then(({ conversation, event }) => ({ id: conversation.id, turnId: event.turnId }));
  await running.store.startNextTurn(id);
  for (const [index, event] of events.entries()) {
    await running.store.append(id, turnId, event, index + 1);
  }
  return { id, turnId };
}

describe("TypeormConversationStore.open", () => {
  it("tells the turn that runs with its last number, and fails nothing", async () => {
    const { id, turnId } = await runningTurnWith([
      { kind: "text_delta", text: "Hel" },
      { kind: "text_delta", text: "lo" },
    ]);
    expect(await reopened(id)).toMatchObject({
      id,
      agent: "demo",
      lastNumber: 4,
      running: { turnId, lastSequence: 2, isStopRequested: false },
    });
    expect(await running.store.find(id)).toMatchObject({ state: "running" });
  });

  it("tells to which process of the agent the turn was given, and when", async () => {
    const input = newConversation();
    await running.store.create(input);
    const instanceId = randomUUID();
    const before = Date.now();
    await running.store.startNextTurn(input.id, undefined, instanceId);
    const told = (await reopened(input.id))?.running;
    expect(told?.instanceId).toBe(instanceId);
    expect(told?.startedAt?.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("tells no question that an earlier turn left open", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    await running.store.addTurn(input.id, randomUUID(), "Two");
    const asked = { questionId: randomUUID(), questions: [questionOf()] };
    const { id, turnId } = input;
    await running.store.append(id, turnId, { kind: "question_asked", ...asked }, 1);
    await running.store.append(id, turnId, { kind: "failed", message: "too much" }, 2);
    await running.store.startNextTurn(id);
    expect((await reopened(id))?.running).not.toHaveProperty("question");
  });

  it("tells that a stop was asked", async () => {
    const { id, turnId } = await runningTurnWith([]);
    await running.store.requestStop(id, turnId);
    expect((await reopened(id))?.running).toMatchObject({ isStopRequested: true });
  });

  it("tells a conversation that has only messages waiting, and none without", async () => {
    const waiting = newConversation();
    await running.store.create(waiting);
    expect(await reopened(waiting.id)).toEqual({ id: waiting.id, agent: "demo", lastNumber: 1 });

    const { id } = await runningTurnWith([{ kind: "completed" }]);
    expect(await reopened(id)).toBeUndefined();
  });

  it("tells no conversation whose only unfinished turn was cancelled", async () => {
    const { id } = await runningTurnWith([{ kind: "completed" }]);
    const waitingId = randomUUID();
    await running.store.addTurn(id, waitingId, "Two");
    expect(await reopened(id)).toEqual({ id, agent: "demo", lastNumber: 4 });
    await running.store.cancelQueued(id, waitingId);
    expect(await reopened(id)).toBeUndefined();
  });

  it("tells the open question, even among texts that look like one or hold a NUL", async () => {
    const asked: AgentEvent = {
      kind: "question_asked",
      questionId: randomUUID(),
      questions: [questionOf()],
      timeoutSeconds: 300,
    };
    const { id } = await runningTurnWith([
      { kind: "text_delta", text: "a \0 character" },
      asked,
      { kind: "text_delta", text: '{"kind":"question_closed"}' },
    ]);
    const question = { questionId: asked.questionId, questions: asked.questions };
    expect((await reopened(id))?.running?.question).toEqual(question);
  });

  it("tells no question once it is closed", async () => {
    const questionId = randomUUID();
    const { id } = await runningTurnWith([
      { kind: "question_asked", questionId, questions: [questionOf()] },
      { kind: "question_closed", questionId, outcome: "timed_out" },
    ]);
    expect((await reopened(id))?.running).not.toHaveProperty("question");
  });

  it("accepts calls only once it is open, and tells the listener before anybody can write", async () => {
    const next = new TypeormConversationStore(running.dataSource);
    let find: Promise<unknown> = Promise.reject(new Error("not told"));
    find.catch(() => {});
    next.onOpen(() => {
      find = next.list();
    });
    const opening = next.open();
    await expect(next.list()).rejects.toMatchObject({ code: "not_connected" });
    await opening;
    await expect(find).resolves.not.toEqual([]);
  });

  it("waits for a creation whose COMMIT was still on its way, and tells it", async () => {
    const proxy = await startDatabaseProxy(running.url);
    const { store, dataSource } = await openStore(proxy.url);
    const input = newConversation();
    proxy.holdNextCommit();
    await expect(store.create(input)).rejects.toMatchObject({ mayBeStored: true });
    const told = reopened(input.id);
    setTimeout(() => {
      proxy.deliverCommit();
    }, 500);
    expect(await told).toEqual({ id: input.id, agent: "demo", lastNumber: 1 });
    await dataSource.destroy();
    proxy.close();
  });

  it("stays closed when the turns cannot be read", async () => {
    const store = new TypeormConversationStore(running.dataSource);
    await running.dataSource.query("ALTER TABLE turns RENAME TO turns_away");
    await expect(store.open()).rejects.toMatchObject({ code: "42P01" });
    await expect(store.list()).rejects.toMatchObject({ code: "not_connected" });
    await running.dataSource.query("ALTER TABLE turns_away RENAME TO turns");
    await store.open();
    expect(await store.list()).not.toEqual([]);
  });
});
