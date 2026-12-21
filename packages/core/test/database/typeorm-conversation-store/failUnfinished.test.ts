import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import {
  newConversation,
  openStore,
  type RunningStore,
  startDatabaseProxy,
  startStore,
  unconnectedStore,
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

describe("TypeormConversationStore.failUnfinished", () => {
  it("fails the running and waiting turns of one conversation, in order", async () => {
    const input = newConversation();
    const other = newConversation();
    const waiting = randomUUID();
    await running.store.create(input);
    await running.store.create(other);
    await running.store.startNextTurn(input.id);
    await running.store.addTurn(input.id, waiting, "Second");
    const events = await running.store.failUnfinished("Lost.", input.id);
    expect(events).toMatchObject([
      { number: 4, turnId: input.turnId, kind: "turn_failed", message: "Lost." },
      { number: 5, turnId: waiting, kind: "turn_failed", message: "Lost." },
    ]);
    expect(await running.store.startNextTurn(input.id)).toBeUndefined();
    expect(await running.store.startNextTurn(other.id)).toBeDefined();
  });

  it("fails those of every conversation, and leaves the ended turns alone", async () => {
    await running.store.failUnfinished("Cleaned.");
    const completed = newConversation();
    const first = newConversation();
    const second = newConversation();
    await running.store.create(completed);
    await running.store.startNextTurn(completed.id);
    await running.store.append(completed.id, completed.turnId, { kind: "completed" });
    await running.store.create(first);
    await running.store.create(second);
    await running.store.startNextTurn(second.id);
    const events = await running.store.failUnfinished("Lost.");
    const failedTurns = events.map((event) => event.turnId).sort();
    expect(failedTurns).toEqual([first.turnId, second.turnId].sort());
    expect(await running.store.lastEventNumber(completed.id)).toBe(3);
    expect(await running.store.failUnfinished("Lost.")).toEqual([]);
  });

  it("does nothing for an unknown conversation", async () => {
    expect(await running.store.failUnfinished("Lost.", randomUUID())).toEqual([]);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().failUnfinished("Lost.")).rejects.toThrow(StoreUnavailableError);
  });

  it("waits for a creation whose COMMIT was still on its way, and fails its turn", async () => {
    const proxy = await startDatabaseProxy(running.url);
    const { store, dataSource } = await openStore(proxy.url);
    const input = newConversation();
    proxy.holdNextCommit();
    await expect(store.create(input)).rejects.toMatchObject({ mayBeStored: true });
    const failing = store.failUnfinished("Lost.", input.id);
    setTimeout(() => {
      proxy.deliverCommit();
    }, 500);
    expect(await failing).toMatchObject([{ number: 2, turnId: input.turnId, message: "Lost." }]);
    expect(await store.startNextTurn(input.id)).toBeUndefined();
    await dataSource.destroy();
    proxy.close();
  });

  it("waits for it too when it fails the turns of every conversation", async () => {
    const proxy = await startDatabaseProxy(running.url);
    const { store, dataSource } = await openStore(proxy.url);
    const input = newConversation();
    proxy.holdNextCommit();
    await expect(store.create(input)).rejects.toMatchObject({ mayBeStored: true });
    const failing = store.failUnfinished("Lost.");
    setTimeout(() => {
      proxy.deliverCommit();
    }, 500);
    expect(await failing).toMatchObject([{ number: 2, turnId: input.turnId }]);
    await dataSource.destroy();
    proxy.close();
  });
});
