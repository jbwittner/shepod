import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  ALREADY_STORED,
  type AppendResult,
  StoreUnavailableError,
} from "../../../src/conversations/conversation-store.ts";
import { ConversationsService } from "../../../src/conversations/conversations.service.ts";
import { EventStream } from "../../../src/conversations/event-stream.ts";
import {
  FakeTurnGateway,
  newConversation,
  openStore,
  type RunningStore,
  startDatabaseProxy,
  startStore,
  unconnectedStore,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** Longest wait for a turn to be given up on a silent database, or for a store to work again. */
const SILENCE_LIMIT_MS = 60_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

/** The number of a stored event; 0 when nothing was stored. */
function numberOf(result: AppendResult): number {
  let number = 0;
  if (result !== undefined && result !== ALREADY_STORED) {
    number = result.number;
  }
  return number;
}

describe("TypeormConversationStore.append", () => {
  it("numbers 20 concurrent events 1, 2, 3… without gaps", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const appended = Array.from({ length: 20 }, (_, i) =>
      running.store.append(input.id, input.turnId, { kind: "text_delta", text: `${i}` }),
    );
    const returned = (await Promise.all(appended)).map(numberOf);
    const everyNumber = Array.from({ length: 22 }, (_, i) => i + 1);
    expect(returned.sort((a, b) => a - b)).toEqual(everyNumber.slice(2));
    const stored = await running.store.eventsAfter(input.id, 0, 100);
    expect(stored.map((event) => event.number)).toEqual(everyNumber);
  });

  it("stores each number of the agent once, a repeated one being neither stored nor refused", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const event = { kind: "text_delta", text: "Hi" } as const;
    expect(await running.store.append(input.id, input.turnId, event, 4)).toMatchObject({
      number: 3,
    });
    expect(await running.store.append(input.id, input.turnId, event, 4)).toBe(ALREADY_STORED);
    expect(await running.store.append(input.id, input.turnId, event, 2)).toBe(ALREADY_STORED);
    // One that the core adds itself has no number.
    expect(await running.store.append(input.id, input.turnId, event)).toMatchObject({ number: 4 });
    expect(await running.store.append(input.id, input.turnId, event, 5)).toMatchObject({
      number: 5,
    });
    expect(await running.store.lastEventNumber(input.id)).toBe(5);
  });

  it("ends the turn with a final event, then takes nothing more for it", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const final = await running.store.append(input.id, input.turnId, { kind: "completed" });
    expect(final).toMatchObject({ number: 3, kind: "turn_completed" });
    const late = { kind: "text_delta", text: "late" } as const;
    expect(await running.store.append(input.id, input.turnId, late)).toBeUndefined();
    expect(await running.store.append(input.id, input.turnId, { kind: "stopped" })).toBeUndefined();
    expect(await running.store.lastEventNumber(input.id)).toBe(3);
  });

  it("keeps a single final event of two that arrive at once", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const finals = await Promise.all([
      running.store.append(input.id, input.turnId, { kind: "completed" }),
      running.store.append(input.id, input.turnId, { kind: "stopped" }),
    ]);
    expect(finals.filter((event) => event !== undefined)).toHaveLength(1);
    expect(await running.store.lastEventNumber(input.id)).toBe(3);
  });

  it("gives undefined for a turn that waits, is unknown or belongs to another conversation", async () => {
    const input = newConversation();
    const other = newConversation();
    await running.store.create(input);
    await running.store.create(other);
    await running.store.startNextTurn(other.id);
    const event = { kind: "context_lost" } as const;
    expect(await running.store.append(input.id, input.turnId, event)).toBeUndefined();
    expect(await running.store.append(input.id, randomUUID(), event)).toBeUndefined();
    expect(await running.store.append(input.id, other.turnId, event)).toBeUndefined();
    expect(await running.store.append(randomUUID(), other.turnId, event)).toBeUndefined();
    expect(await running.store.lastEventNumber(input.id)).toBe(1);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(
      unconnectedStore().append(randomUUID(), randomUUID(), { kind: "completed" }),
    ).rejects.toThrow(StoreUnavailableError);
  });

  it(
    "ends as failed a turn during which the database goes silent, then runs the next message",
    async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const proxy = await startDatabaseProxy(running.url);
      const { store, dataSource } = await openStore(proxy.url);
      const gateway = new FakeTurnGateway();
      const service = new ConversationsService(store, gateway, new EventStream());
      const { id } = await service.create("demo", "One");
      await vi.waitFor(() => gateway.turnAt(0));
      proxy.silence();
      gateway.turnAt(0).listener.onEvent({ kind: "context_lost" });
      const calls = [service.list(), service.find(id), service.addTurn(id, "Refused")];
      for (const call of await Promise.allSettled(calls)) {
        expect(call).toMatchObject({ status: "rejected" });
        expect((call as PromiseRejectedResult).reason).toBeInstanceOf(StoreUnavailableError);
      }
      await vi.waitFor(() => {
        expect(gateway.stops).toHaveLength(1);
      }, SILENCE_LIMIT_MS);
      proxy.restore();
      await vi.waitFor(() => service.addTurn(id, "Two"), { timeout: SILENCE_LIMIT_MS });
      await vi.waitFor(() => gateway.turnAt(1), SILENCE_LIMIT_MS);
      expect(gateway.turnAt(1).turn.text).toBe("Two");
      const events = await running.store.eventsAfter(id, 2, 10);
      expect(events).toMatchObject([
        { number: 3, kind: "turn_failed", message: "The database was unavailable, turn lost." },
        { number: 4, kind: "user_message", text: "Two" },
        { number: 5, kind: "turn_started" },
      ]);
      service.close();
      await dataSource.destroy();
      proxy.close();
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );

  it(
    "goes on with a turn during which the database is silent for a moment, each event stored once",
    async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const proxy = await startDatabaseProxy(running.url);
      const { store, dataSource } = await openStore(proxy.url);
      const gateway = new FakeTurnGateway();
      const service = new ConversationsService(store, gateway, new EventStream());
      const { id } = await service.create("demo", "One");
      await vi.waitFor(() => gateway.turnAt(0));
      const { listener } = gateway.turnAt(0);
      proxy.silence();
      const names = Array.from({ length: 20 }, (_, index) => `tool ${index}`);
      for (const name of names) {
        listener.onEvent({ kind: "tool_started", toolUseId: name, name, summary: "" });
      }
      listener.onEvent({ kind: "completed" });
      // Longer than one call: the first attempt is given up during the silence.
      await new Promise((resolve) => {
        setTimeout(resolve, 7_000);
      });
      proxy.restore();
      await vi.waitFor(async () => {
        expect(await running.store.lastEventNumber(id)).toBe(names.length + 3);
      }, SILENCE_LIMIT_MS);
      const events = await running.store.eventsAfter(id, 2, 100);
      expect(events.map((event) => ("name" in event ? event.name : event.kind))).toEqual([
        ...names,
        "turn_completed",
      ]);
      expect(gateway.stops).toEqual([]);
      service.close();
      await dataSource.destroy();
      proxy.close();
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );

  it(
    "gives its connection up after a silence, and the server frees the conversation",
    async () => {
      const proxy = await startDatabaseProxy(running.url);
      const { store, dataSource } = await openStore(proxy.url);
      const input = newConversation();
      await store.create(input);
      await store.startNextTurn(input.id);
      proxy.silence();
      const start = Date.now();
      const event = { kind: "context_lost" } as const;
      const failure = store.append(input.id, input.turnId, event);
      await expect(failure).rejects.toMatchObject({ code: "timed_out", mayBeStored: false });
      expect(Date.now() - start).toBeLessThan(8_000);
      proxy.restore();
      // More calls than the pool has connections: each answers: none of them holds a query or a transaction left open.
      const appended = Array.from({ length: 30 }, () =>
        store.append(input.id, input.turnId, event),
      );
      expect((await Promise.all(appended)).map(numberOf)).not.toContain(0);
      await dataSource.destroy();
      proxy.close();
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
